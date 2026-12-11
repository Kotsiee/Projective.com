import { getAnonClient, getServiceClient } from "../../core/supabase.ts";
import type { ErasureReauthPorts, GrantOutcome } from "./erasure-reauth.ts";
import { type GoTrueError, passwordCheckOf } from "./sign-in-change.ts";

/** A grant's session, as supabase-js returns it. */
interface GrantSession {
	access_token: string;
	user: { id: string };
}

/** What a grant answered, read into a {@link GrantOutcome}. */
function outcomeOf(
	session: GrantSession | null | undefined,
	error: GoTrueError | null,
	refusalOf: (error: GoTrueError) => Exclude<GrantOutcome["kind"], "ok"> | "ok",
): GrantOutcome {
	if (error) {
		const kind = refusalOf(error);
		// An unconfirmed address reads as a passed check elsewhere, but it mints no session to ask with.
		return kind === "ok" ? { kind: "unavailable" } : { kind };
	}
	if (!session) return { kind: "unavailable" };
	return { kind: "ok", session: { userId: session.user.id, accessToken: session.access_token } };
}

/** GoTrue's ID-token grant refusals: too many tries, a token it would not accept, or an outage. */
function idTokenRefusalOf(error: GoTrueError): Exclude<GrantOutcome["kind"], "ok"> {
	if (error.status === 429 || error.code?.startsWith("over_")) return "throttled";
	if (typeof error.status === "number" && error.status >= 400 && error.status < 500) {
		return "incorrect";
	}
	return "unavailable";
}

/**
 * The live {@link ErasureReauthPorts} for one signed-in caller (Decision #743).
 *
 * The service role makes two GoTrue admin calls, each safe for its own reason:
 *
 * - `getUserById(userId)` reads the account's sign-in address and Google identity. `userId` is the
 *   verified session's subject, never request input.
 * - `signOut(grantToken, "local")` revokes only the session the check itself minted.
 *
 * Both grants are GoTrue's own, on the anonymous client: the password grant with the bot check's token,
 * and the ID-token grant, which verifies the Google token's signature, audience and nonce.
 */
export function liveErasureReauthPorts(userId: string): ErasureReauthPorts {
	return {
		async account() {
			try {
				const { data, error } = await getServiceClient().auth.admin.getUserById(userId);
				if (error || !data.user) return null;
				const google = (data.user.identities ?? []).find((identity) =>
					identity.provider === "google"
				);
				const subject = google?.identity_data?.sub ?? google?.id;
				return {
					email: data.user.email ?? null,
					googleSubject: typeof subject === "string" && subject !== "" ? subject : null,
				};
			} catch {
				return null;
			}
		},

		async passwordGrant(email, password, captchaToken) {
			try {
				const { data, error } = await getAnonClient().auth.signInWithPassword({
					email,
					password,
					options: { captchaToken },
				});
				return outcomeOf(data.session, error, passwordCheckOf);
			} catch {
				return { kind: "unavailable" };
			}
		},

		async idTokenGrant(credential, nonce) {
			try {
				const { data, error } = await getAnonClient().auth.signInWithIdToken({
					provider: "google",
					token: credential,
					nonce,
				});
				return outcomeOf(data?.session, error, idTokenRefusalOf);
			} catch {
				return { kind: "unavailable" };
			}
		},

		async revoke(accessToken) {
			try {
				const { error } = await getServiceClient().auth.admin.signOut(accessToken, "local");
				if (error) {
					console.warn(`[AccountLifecycle] erasure check session not revoked: ${error.status}`);
				}
			} catch {
				console.warn("[AccountLifecycle] erasure check session not revoked: unreachable");
			}
		},
	};
}
