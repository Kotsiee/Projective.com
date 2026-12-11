import { type ActingUser, actingUserId } from "../../core/acting-user.ts";
import { getServiceClient } from "../../core/supabase.ts";
import type { ReadActor } from "../read-actor.ts";
import type { InterestRow } from "./interest-rows.ts";

/**
 * interest-writer — how resolved discovery events reach `search.interest_events` (PRD-C36).
 *
 * The table has one writer, the `search.fn_record_interest_events` door, and only the service role
 * may execute it: no client role holds INSERT, so a script holding fresh session keys cannot write
 * impressions, clicks or page views around `POST /api/explore/events` and its rate limit. The door
 * takes the viewer (`p_actor`) on trust, so it is proven here from the viewer's own access token
 * ({@link actingUserId}), never read from `ReadActor.userId`, which is an unverified decode. A guest,
 * a token that does not verify or names someone else (401), or keys that cannot be read (503) write
 * the batch unattributed rather than lose it: a beacon sent from `pagehide` routinely outlives its
 * session. The door stamps `created_at` itself, and its BEFORE INSERT triggers still drop a minor's
 * rows, a seller's own view and a repeat view.
 */

// #region The door
/** The door's name in the `search` schema; `00002510` grants it to `service_role` only. */
export const INTEREST_EVENTS_DOOR = "fn_record_interest_events";

/** One call of the door: the viewer (or nobody) and the batch. It answers the rows the database kept. */
export type InterestDoorCall = (
	actorId: string | null,
	rows: readonly InterestRow[],
) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

const callDoor: InterestDoorCall = (actorId, rows) =>
	getServiceClient().schema("search").rpc(INTEREST_EVENTS_DOOR, {
		p_actor: actorId,
		p_events: rows,
	});
// #endregion

// #region Writing a batch
/** What {@link writeInterestRows} reaches beyond its input; a test supplies each. */
export interface InterestWriteDeps {
	acting?: (actor: ReadActor) => Promise<ActingUser>;
	door?: InterestDoorCall;
}

/**
 * Store resolved rows through the door, attributed to the viewer once their token verifies and to
 * nobody otherwise. Answers how many rows the database kept; throws when the door refuses the batch
 * or cannot be reached.
 */
export async function writeInterestRows(
	actor: ReadActor,
	rows: readonly InterestRow[],
	deps: InterestWriteDeps = {},
): Promise<number> {
	const acting = await (deps.acting ?? actingUserId)(actor);
	const actorId = acting.ok ? acting.userId : null;
	const { data, error } = await (deps.door ?? callDoor)(actorId, rows);
	if (error) throw new Error(`search.${INTEREST_EVENTS_DOOR} failed: ${error.message}`);
	return typeof data === "number" ? data : 0;
}
// #endregion
