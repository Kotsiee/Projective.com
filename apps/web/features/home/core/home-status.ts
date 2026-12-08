import type { HomeIdentity } from "@projective/types/home";
import type { PresenceDocument } from "@projective/types/org";
import type { ProfileHours } from "@projective/types/profile";
import {
	type PresenceLoad,
	statusAt,
	type StatusReading,
} from "@web/features/shell/core/account-setup.ts";
import { myPresence } from "@web/features/shell/core/presence-state.ts";

/**
 * home-status — what the `/home` band's two live status parts (the avatar's pip and the status
 * control beside the facts) read, so both redraw the moment the status is changed anywhere on the
 * page: in the band's own picker, or in the header's account menu (Decision #701).
 */

// #region Source
/** The person's status inputs as the band carries them across the island boundary. */
export interface HomeStatusSource {
	/** The status document the page was rendered with; the shared store supersedes it once seeded. */
	presence: PresenceDocument | null;
	/** The published working hours Auto reads. */
	hours: ProfileHours | null;
	/** The held load (a seller's), which Auto reads Busy from at the soft cap. */
	load: PresenceLoad | null;
	/** The viewer's zone, for the edge a hand-set status clears at. */
	timeZone?: string;
}

/** The band's status inputs from a person's identity (the band draws them on a person's own home only). */
export function homeStatusSource(
	identity: HomeIdentity,
	timeZone: string | undefined,
): HomeStatusSource {
	const workload = identity.workload ?? null;
	return {
		presence: identity.presence ?? null,
		hours: identity.presenceHours ?? null,
		load: workload ? { current: workload.currentWi, cap: workload.maxWi } : null,
		timeZone,
	};
}
// #endregion

// #region Reading
/** The status now, from the shared store when a surface has seeded it, else from the page's read. */
export function liveHomeStatus(source: HomeStatusSource, now: number): StatusReading | null {
	const doc = myPresence.value ?? source.presence;
	return statusAt(source.hours, doc, now, source.load, source.timeZone);
}
// #endregion
