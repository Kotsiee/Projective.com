/**
 * promotion-telemetry — the pure rules behind the `PromotionTracker` island (Decision #770): where card
 * events go, and which promoted listings this device has asked not to see.
 *
 * A signed-in viewer's "Hide" is kept by the server, which stops choosing the listing for them. A guest has
 * no account to keep it on, so it is also kept here, on the device.
 */

// #region Endpoint
/** Where promoted-card views, clicks and hides are sent. */
export const PROMOTION_EVENTS_URL = "/api/explore/promotions";
// #endregion

// #region Hidden on this device
/** How long a hidden promotion stays hidden on this device. */
export const HIDE_FOR_MS = 90 * 24 * 60 * 60 * 1000;

/** Each hidden listing's item id and when it may be promoted here again (epoch ms). */
export type HiddenPromotions = Readonly<Record<string, number>>;

/** Decode the stored list without the ones whose time is up; anything malformed reads as none. */
export function parseHidden(raw: string | null, now: number): HiddenPromotions {
	if (!raw) return {};
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
		return Object.fromEntries(
			Object.entries(parsed).filter(([, until]) => typeof until === "number" && until > now),
		);
	} catch {
		return {};
	}
}

/** The list with `itemId` hidden from now. */
export function withHidden(
	hidden: HiddenPromotions,
	itemId: string,
	now: number,
): HiddenPromotions {
	return { ...hidden, [itemId]: now + HIDE_FOR_MS };
}
// #endregion
