/**
 * Whether a database failure says the caller's BEARER is stale or unverifiable — a session problem,
 * not a database one.
 *
 * PostgREST answers an expired or unverifiable access token with `PGRST301` — "JWT expired", or "No
 * suitable key or wrong key type" — and supabase-js surfaces it as an ordinary error, often wrapped
 * in a message of our own ("projects.projects read failed: JWT expired"), so the code itself is gone
 * by the time a catch sees it. The phrases are what survives.
 *
 * Both directions answer it with a `401`: a write (`live-writes.ts`) and a read
 * (`ProjectBackendService`'s live roads, PRD-B8). A `401` re-arms `apiFetch`'s refresh-and-retry and
 * lets a page offer "Sign in again"; a `5xx` would promise a retry that can never succeed while the
 * person holds a refresh token that would fix it at once.
 */
export function isStaleBearer(message: string): boolean {
	return message.includes("JWT expired") ||
		message.includes("JWSError") ||
		message.includes("PGRST301") ||
		message.includes("No suitable key") ||
		message.includes("invalid claim") ||
		message.includes("jwt malformed");
}
