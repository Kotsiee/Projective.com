import type { DiscoveryFactorId } from "@projective/types/explore";
import type { IconName } from "@ui/icons/core/paths.tsx";

/**
 * step-icons — the glyph every Discovery and Readiness Score step wears in its 28px icon well
 * (Decision #716). There is one map for all three scores (a freelancer's, a team's and a business's)
 * so the three modals stay one family. A step reads by what it asks for: `image` for a photo or brand
 * mark, `shield-check` for an identity or business check, `wallet` for payouts and funding,
 * `user-plus` for seating or inviting someone, `pie-chart` for a payout split.
 *
 * Keyed by the SQL's own ids: a setup step (`setup_profile`), a profile part (`photo`), a growth
 * signal (`catalog_listings`) and a business step (`kyb`). `step-icons.test.ts` checks that every id
 * the scores can return has a glyph, so a new step cannot fall back to the plain ring unnoticed.
 *
 * Pure: no DOM, no signals.
 */

// #region Steps
/** A step, part or signal's glyph, by its id. */
export const STEP_ICON: Readonly<Record<string, IconName>> = {
	// A freelancer's setup (search.fn_compute_freelancer_discovery_score).
	setup_account: "mail",
	setup_profile: "user",
	setup_identity: "shield-check",
	setup_payout: "wallet",
	setup_first_service: "service",
	setup_first_product: "box",
	setup_first_proposal: "send",
	// The profile step's parts (search.fn_discovery_part) — a team's too (Decision #719).
	photo: "image",
	headline: "font-type",
	bio: "document",
	skills: "tag",
	hours: "clock",
	showcase: "page-thumbnails",
	// A team's setup (search.fn_compute_team_discovery_score).
	setup_team_profile: "members",
	setup_roster: "user-plus",
	setup_team_payout: "pie-chart",
	setup_team_publish: "globe",
	setup_first_offer: "service",
	// Growth signals (search.fn_discovery_factor), each named for what earns it.
	catalog_listings: "catalogue",
	catalog_portfolio: "image",
	catalog_media: "image",
	catalog_rated: "star",
	ratings_average: "star",
	ratings_volume: "message",
	ratings_repeat: "repeat",
	standing_score: "analytics",
	standing_delivery: "hourglass",
	standing_stages: "stages",
	search_skills: "tag",
	search_available: "calendar",
	search_response: "message",
	// A business's Readiness Score (org.fn_compute_business_setup_score): the profile, then its parts.
	profile: "building",
	brand_mark: "image",
	description: "document",
	location: "pin-location",
	invite_colleague: "user-plus",
	kyb: "shield-check",
	fund_wallet: "wallet",
	spend_rules: "shield",
	publish: "globe",
};

/** A growth factor's glyph: the fallback for a signal the map does not name yet. */
export const FACTOR_ICON: Readonly<Record<DiscoveryFactorId, IconName>> = {
	catalog: "catalogue",
	ratings: "star",
	standing: "analytics",
	search: "explore",
};

/** The glyph when nothing names one: the open ring of an ordinary checklist step. */
export const FALLBACK_STEP_ICON: IconName = "circle";

/** The glyph for a step, part or signal; a signal the map does not know takes its factor's. */
export function stepIcon(id: string, factor?: DiscoveryFactorId | null): IconName {
	return STEP_ICON[id] ?? (factor ? FACTOR_ICON[factor] : FALLBACK_STEP_ICON);
}
// #endregion
