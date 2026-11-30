import { z } from "zod";
import type { UserContext } from "../auth/user-context.ts";

/**
 * `home` context — who the signed-in `/home` command center is FOR (PRD-A1).
 *
 * Home is one page per active principal: the person acting as themselves, a team they act as, or a
 * business they act as — with a 13–17 account's home narrowed whatever it acts as. Everything here is
 * derived from the session's {@link UserContext}; nothing is read from the request, so a `?as=` or a
 * forged query cannot widen what a home shows (the actor is derived, never accepted —
 * `@server/services/read-actor.ts`).
 */

// #region Vocabulary
/** The three addresses of home: `/home`, `/home/analytics`, `/home/activity`. */
export const HomeTab = z.enum(["overview", "analytics", "activity"]);
export type HomeTab = z.infer<typeof HomeTab>;

/**
 * Which home this is. `restricted` wins over every other kind: a 13–17 account sees the narrowed
 * home (no money, no selling, no analytics) whatever context its token names (Decision #192).
 * An enterprise context is a buyer organisation and reads as `business`: both are client entities
 * with a pooled wallet and the same attention duties.
 */
export const HomeContextKind = z.enum(["personal", "team", "business", "restricted"]);
export type HomeContextKind = z.infer<typeof HomeContextKind>;

/**
 * Which side of the marketplace the home leads with. A team is always the seller side and a business
 * always the buyer side; a person reads `freelancer` once the freelancer suite is unlocked (it layers
 * on top of the client capability, never replacing it) and `client` before.
 */
export const HomePersona = z.enum(["freelancer", "client"]);
export type HomePersona = z.infer<typeof HomePersona>;

/** The resolved home context: its kind, its persona and the principal it reads for. */
export const HomeContextSchema = z.object({
	kind: HomeContextKind,
	persona: HomePersona,
	/** The principal the reads are scoped to — the person, or the team / business acted as. */
	principal: z.object({
		type: z.enum(["personal", "team", "business", "enterprise"]),
		/** The user id for `personal`; the entity id otherwise. */
		id: z.string().max(64),
		handle: z.string().max(40).nullable(),
	}),
});
export type HomeContext = z.infer<typeof HomeContextSchema>;
// #endregion

// #region Resolution
/** The {@link UserContext} facts a home context is resolved from. */
export type HomeContextFacts = Pick<
	UserContext,
	"contextType" | "contextId" | "handle" | "isFreelancer" | "restricted" | "userId"
>;

/**
 * Resolve the home a signed-in viewer sees. Restriction is checked first so no other branch can
 * hand a minor a seller or buyer home.
 */
export function resolveHomeContext(facts: HomeContextFacts): HomeContext {
	const principal = {
		type: facts.contextType,
		id: facts.contextType === "personal" ? (facts.userId ?? facts.contextId) : facts.contextId,
		handle: facts.handle,
	};
	if (facts.restricted) return { kind: "restricted", persona: "client", principal };
	switch (facts.contextType) {
		case "team":
			return { kind: "team", persona: "freelancer", principal };
		case "business":
		case "enterprise":
			return { kind: "business", persona: "client", principal };
		default:
			return {
				kind: "personal",
				persona: facts.isFreelancer ? "freelancer" : "client",
				principal,
			};
	}
}

/** Whether the home reads the seller side (a team, or a person with the freelancer suite). */
export function isSellerHome(context: Pick<HomeContext, "kind" | "persona">): boolean {
	return context.kind !== "restricted" && context.persona === "freelancer";
}

/** Whether the home reads the buyer side (a business, or a person without the freelancer suite). */
export function isBuyerHome(context: Pick<HomeContext, "kind" | "persona">): boolean {
	return context.kind !== "restricted" && context.persona === "client";
}
// #endregion

// #region Addresses
/** Each tab's address. */
export const HOME_TAB_PATH: Record<HomeTab, string> = {
	overview: "/home",
	analytics: "/home/analytics",
	activity: "/home/activity",
};

/**
 * Where a request for `tab` must go instead, or `null` when the viewer may open it. A restricted
 * account has no analytics (money and selling figures it may not hold), so `/home/analytics` sends it
 * to `/home` — the dashboard guard's restricted fallback says the same (`RESTRICTED_PATH_PREFIXES`).
 */
export function homeTabRedirect(kind: HomeContextKind, tab: HomeTab): string | null {
	if (kind === "restricted" && tab === "analytics") return HOME_TAB_PATH.overview;
	return null;
}
// #endregion
