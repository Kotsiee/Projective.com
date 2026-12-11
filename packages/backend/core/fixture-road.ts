/**
 * fixture-road.ts — whether a gated-off domain may answer from its fixture road here: never in
 * production (LD4, PRD-B5).
 *
 * ## The rule
 *
 * With a `*_BACKEND_LIVE` gate off, a domain's gated sub-features answer from a fixture road: demo
 * records, a stub session, or an acknowledgement that stores nothing ({@link MOCK_REGISTRY}'s
 * `fixtureRoad`). That is a development affordance. In production (`DENO_ENV=production`, or
 * `DENO_ENV` unset, which counts as production so a deploy that forgets it fails closed) the same
 * branch answers its domain's 503 "isn't available" message instead: a visitor's vote that "works"
 * and vanishes, or a page of demo ideas presented as real ones, is worse than an honest refusal.
 *
 * Each registry entry with a fixture road says what its road does in production (`production`):
 * `refuses`, with the message {@link fixturesRefused} answers, or `serves`, with why its gate-off
 * answer is not demo data (editorial's authored content is the real content). Nothing here reads a
 * gate: a service asks its own `is*BackendLive()` first, and only its gate-off branch asks this.
 *
 * ## Two shapes of refusal
 *
 *  - A service that answers a `ServiceResult` returns {@link fixturesRefused}: the page or island
 *    shows its own unavailable state.
 *  - A branch that answers something else (a null, a list, a void side effect) calls
 *    {@link assertFixtureRoad}, which throws {@link FixturesRefusedError}; `routes/_error.tsx` turns an
 *    uncaught one into a 503.
 *
 * Core does not depend on the service layer, so the refusal is shaped like a failed `ServiceResult`
 * without importing it (as `supabase.ts`'s `mocksForcedResult` is).
 */

import { serverEnv } from "./env.ts";
import { MOCK_REGISTRY, type MockDomain } from "../mocks/registry.ts";

// #region Rule
/** `details.reason` on every refusal this module answers, so a caller or a test can tell it apart. */
export const FIXTURES_REFUSED_REASON = "fixtures_refused";

/** The copy a domain whose production road `serves` would answer if a caller refused it anyway. */
const GENERIC_UNAVAILABLE = "This isn't available right now.";

/**
 * Whether a gated-off domain may answer from its fixture road in this environment: `false` in
 * production. `appEnv` is `serverEnv().appEnv` by default, which reads an unset `DENO_ENV` as
 * `production`.
 */
export function fixtureRoadAllowed(appEnv: string = serverEnv().appEnv): boolean {
	return appEnv.trim().toLowerCase() !== "production";
}

/** The 503 message a domain answers in production instead of its fixture road. */
export function fixturesRefusedMessage(domain: MockDomain): string {
	const production = MOCK_REGISTRY[domain].production;
	return production?.road === "refuses" ? production.message : GENERIC_UNAVAILABLE;
}
// #endregion

// #region Refusals
/** A failed `ServiceResult`, shaped without importing the service layer. */
export interface FixturesRefusedResult {
	ok: false;
	status: 503;
	message: string;
	details: { reason: typeof FIXTURES_REFUSED_REASON; domain: MockDomain };
}

/**
 * The 503 a gated-off branch answers in production: the domain's registry message, or `message` when
 * the service already has its own copy for this refusal.
 */
export function fixturesRefused(domain: MockDomain, message?: string): FixturesRefusedResult {
	return {
		ok: false,
		status: 503,
		message: message ?? fixturesRefusedMessage(domain),
		details: { reason: FIXTURES_REFUSED_REASON, domain },
	};
}

/**
 * {@link fixturesRefused} when the fixture road is closed here, else `null`: the one line a
 * `ServiceResult` branch starts with (`const refused = refuseFixtures("x"); if (refused) return refused;`).
 */
export function refuseFixtures(domain: MockDomain, message?: string): FixturesRefusedResult | null {
	return fixtureRoadAllowed() ? null : fixturesRefused(domain, message);
}

/** Thrown by {@link assertFixtureRoad} from a branch that cannot answer a `ServiceResult`. */
export class FixturesRefusedError extends Error {
	/** Stable tag, so the check survives a second copy of this module in a bundle. */
	readonly code = "FIXTURES_REFUSED";
	/** The status the request should answer with. */
	readonly status = 503;

	constructor(readonly domain: MockDomain) {
		super(fixturesRefusedMessage(domain));
		this.name = "FixturesRefusedError";
	}
}

/** True for a {@link FixturesRefusedError}, from this module or a duplicate of it. */
export function isFixturesRefused(error: unknown): error is FixturesRefusedError {
	return error instanceof FixturesRefusedError ||
		(error instanceof Error && (error as { code?: unknown }).code === "FIXTURES_REFUSED");
}

/** Throws {@link FixturesRefusedError} where the fixture road is closed (production). */
export function assertFixtureRoad(domain: MockDomain): void {
	if (!fixtureRoadAllowed()) throw new FixturesRefusedError(domain);
}
// #endregion
