import type { WorkspaceDetail, WorkspaceKind } from "@projective/types/workspace";
import {
	answerOf,
	ArcCache,
	cachedRead,
	cacheKey,
	READ_CACHE_MAX_ENTRIES,
	READ_CACHE_TTL_MS,
	Uncached,
} from "../../core/cache.ts";
import { tenantOf } from "../read-actor.ts";
import { readDetail } from "./live-detail.ts";
import type { LiveActor } from "./live-support.ts";

/**
 * live-seats — the caller's seat on each of several entities: what it is called and the capabilities
 * the caller holds there, for a surface that only needs to know which entities let them do something
 * (the `/catalogue` lane's team sections, D-21).
 *
 * The capabilities come from the console detail (`org.get_workspace_detail`): the roster read carries
 * the role, not the capabilities a custom role resolves to, and no capability door is granted to a
 * signed-in caller on its own. So the set is held as ONE entry per tenant (Decision #341, ruling E1
 * Q11: viewer-scoped, 30 s), keyed by the entities asked about: a navigation inside the TTL reads
 * nothing, where it used to read one detail per team every time. Joining or leaving an entity changes
 * the ids and so the key; a role change reaches the lane within the TTL, and the database still
 * decides every read and write made as the team.
 */

// #region Seats
/** One entity the caller is an active member of, and the capabilities their seat holds there. */
export type WorkspaceSeat = Pick<
	WorkspaceDetail,
	"id" | "kind" | "handle" | "name" | "viewerCapabilities"
>;

/** The seats, one entry per tenant, kind and set of entities. Per isolate. */
const seatReads = new ArcCache<unknown>({
	maxEntries: READ_CACHE_MAX_ENTRIES,
	ttlMs: READ_CACHE_TTL_MS,
});

/**
 * The caller's seats on `entityIds` (row ids of `kind`), through {@link seatReads}: an entity the
 * database says they are not an active member of (403), or that is gone (404), is left out. A set
 * one of whose reads failed any other way is answered without the missing seats and never stored,
 * so the next navigation reads again. `read` is the detail read (a test's fake).
 */
export function readSeats(
	kind: WorkspaceKind,
	entityIds: readonly string[],
	actor: LiveActor,
	read: typeof readDetail = readDetail,
): Promise<WorkspaceSeat[]> {
	const ids = [...new Set(entityIds)].sort();
	const key = cacheKey(tenantOf(actor), `workspace.seats.${kind}`, { ids });
	return answerOf(cachedRead(seatReads, key, async () => {
		const reads = await Promise.all(ids.map((id) => read(kind, id, actor).catch(() => null)));
		const seats: WorkspaceSeat[] = [];
		let complete = true;
		for (const res of reads) {
			if (res?.ok && res.data) {
				const { id, kind, handle, name, viewerCapabilities } = res.data;
				seats.push({ id, kind, handle, name, viewerCapabilities });
			} else if (!res || (res.status !== 403 && res.status !== 404)) {
				// Only "not a member" (403) and "no such entity" (404) are answers; anything else failed.
				complete = false;
			}
		}
		if (!complete) throw new Uncached(seats);
		return seats;
	}));
}

/** Forget every held seat. Tests only. */
export function clearSeatsForTesting(): void {
	seatReads.clear();
}
// #endregion
