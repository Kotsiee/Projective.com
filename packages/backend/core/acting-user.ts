import { type AccessTokenVerifier, createAccessTokenVerifier, jwksUrlFor } from "./access-token.ts";
import { serverEnv } from "./env.ts";
import { isAuthBackendLive } from "./supabase.ts";

/**
 * acting-user — the person a service-role door acts for, proven from their own access token (T&S SN4;
 * Decisions #621 (C), #650 (A)).
 *
 * The public-copy write doors (a profile's headline and bio, listing, product and service copy, a
 * project's brief) are called by their write service as `service_role`, after it has screened the text,
 * with the acting user passed in (`p_actor`). The database takes that id on trust, so the service must
 * not: `ReadActor.userId` comes from an UNVERIFIED decode of the token (`read-actor.ts`), and a forged
 * one would otherwise let a caller write as anyone. {@link actingUserId} verifies the token's signature,
 * expiry and audience locally (the project JWKS, or HS256 with `SUPABASE_JWT_SECRET`, as
 * `AuthBackendService.verifyAccessToken` does) and answers with its `sub`, which must be the actor's.
 *
 * Outside production with the auth backend not live there is no issuer to verify against (the stub
 * and `dev:mock` sessions are hand-made tokens), so the actor's id is taken as it is, exactly as
 * `verifyAccessToken` trusts such a session by presence. Production always verifies.
 */

// #region Verifier
let cached: { config: string; instance: AccessTokenVerifier } | null = null;

function projectVerifier(): AccessTokenVerifier {
	const { supabaseUrl, supabaseJwtSecret } = serverEnv();
	const jwksUrl = supabaseUrl ? jwksUrlFor(supabaseUrl) : undefined;
	const config = `${jwksUrl ?? ""}\n${supabaseJwtSecret ?? ""}`;
	if (cached?.config !== config) {
		cached = {
			config,
			instance: createAccessTokenVerifier({ jwksUrl, hsSecret: supabaseJwtSecret }),
		};
	}
	return cached.instance;
}
// #endregion

// #region The acting user
/** Why there is no acting user: not signed in (401), or the keys could not be read (503). */
export type ActingUserRefusal = { ok: false; status: 401 | 503 };

/** Who a door may act for. */
export type ActingUser = { ok: true; userId: string } | ActingUserRefusal;

/** What {@link actingUserId} reads; a test supplies each. */
export interface ActingUserDeps {
	/** Whether tokens can be verified here (production, or the auth backend live). */
	verifying?: boolean;
	verifier?: AccessTokenVerifier;
}

/**
 * The verified id of the signed-in person an actor stands for, or why there is none. The token's `sub`
 * must equal `actor.userId`: a mismatch is a forged context and refused as not signed in.
 */
export async function actingUserId(
	actor: { userId: string; accessToken?: string },
	deps: ActingUserDeps = {},
): Promise<ActingUser> {
	const token = actor.accessToken ?? "";
	if (!actor.userId || !token) return { ok: false, status: 401 };
	const verifying = deps.verifying ?? (isAuthBackendLive() || serverEnv().appEnv === "production");
	if (!verifying) return { ok: true, userId: actor.userId };
	const verdict = await (deps.verifier ?? projectVerifier()).verify(token);
	if (verdict.status === "unavailable") return { ok: false, status: 503 };
	if (verdict.status !== "valid") return { ok: false, status: 401 };
	const sub = verdict.payload.sub;
	if (typeof sub !== "string" || sub !== actor.userId) return { ok: false, status: 401 };
	return { ok: true, userId: sub };
}
// #endregion
