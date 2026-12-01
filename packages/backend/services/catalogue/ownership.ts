import type { ReadActor } from "../read-actor.ts";

/** The owner columns of a `catalogue.listings` row. */
export interface ListingOwnerColumns {
	owner_user_id: string;
	owner_team_id: string | null;
}

/**
 * Whether the actor manages this listing: a team listing in that team's acting context (or as the
 * person who created it, outside any team context), a personal listing as its owner. The console and
 * the owner's preview both ask this, so a listing is never manageable in one and hidden in the other.
 * It decides what the console offers, never what a write may do: every door asks
 * `catalogue.fn_manages_listing` (a team listing's `publish_listings` holders, whoever created it,
 * Decision #500 (A)), so a creator who no longer holds it is refused there in words.
 */
export function ownsListing(
	listing: ListingOwnerColumns,
	actor: Pick<ReadActor, "userId" | "contextType" | "contextId">,
): boolean {
	if (listing.owner_team_id) {
		return actor.contextType === "team"
			? actor.contextId === listing.owner_team_id
			: listing.owner_user_id === actor.userId;
	}
	return listing.owner_user_id === actor.userId;
}
