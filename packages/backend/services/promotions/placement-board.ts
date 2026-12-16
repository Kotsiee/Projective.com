import { z } from "zod";
import { ArcCache } from "../../core/cache.ts";
import { getServiceClient } from "../../core/supabase.ts";
import { PlacementSurfaceSchema } from "@projective/types/catalogue";
import type { PromotionSlotOutcome } from "@projective/types/explore";
import type { PlacementSurface } from "@projective/types/catalogue";
import type { BoardFlight, PromotionDials, PromotionViewer } from "./placement-engine.ts";

/**
 * placement-board — what the placement engine reads and what it reports back, through the service-role
 * doors of `00001178` (Decision #770).
 *
 * The board (every flight that may show, with how far behind each is) and each viewer's limits are worked
 * out by the database on read, so there are no live counters to drift; this server keeps each answer for
 * {@link BOARD_TTL_MS}. How slots were used is added up in memory and sent about once a minute.
 *
 * Everything fails soft and closed: a board or a viewer that cannot be read shows no promoted slot, never
 * an unchecked one, and a search is never refused for it.
 */

// #region Constants
/** How long the board and a viewer's limits are reused. */
export const BOARD_TTL_MS = 30_000;

/** The most viewers' limits one server holds at once. */
const VIEWERS_MAX = 2_000;

/** How often counted slots are sent, and the most rows one call takes (the door's own limit). */
export const SLOT_FLUSH_MS = 60_000;
const SLOT_ROWS_MAX = 200;
// #endregion

// #region Wire shapes
const BoardSchema = z.object({
	dials: z.object({
		slots_per_rail: z.number().int().min(0).max(10),
		match_min: z.number(),
		related_min: z.number(),
		related_relative: z.number(),
		personal: z.boolean(),
		personal_top_share: z.number(),
	}),
	flights: z.array(z.object({
		id: z.string(),
		entity_type: z.string(),
		entity_id: z.string(),
		surface: PlacementSurfaceSchema,
		owner: z.string(),
		reliability: z.number(),
		need: z.number().positive(),
		turn: z.number().int(),
		held: z.boolean(),
	})),
});

const ViewerSchema = z.object({
	restricted: z.boolean(),
	personal: z.boolean(),
	capped: z.array(z.string()),
	muted: z.array(z.string()),
	owners: z.array(z.string()),
});

/** The live flights on sale and the dials that choose between them. */
export interface PromotionBoard {
	dials: PromotionDials;
	flights: ReadonlyArray<BoardFlight & { entityType: string }>;
}

function boardOf(raw: unknown): PromotionBoard {
	const { dials, flights } = BoardSchema.parse(raw);
	return {
		dials: {
			slotsPerRail: dials.slots_per_rail,
			matchMin: dials.match_min,
			relatedMin: dials.related_min,
			relatedRelative: dials.related_relative,
			personal: dials.personal,
			personalTopShare: dials.personal_top_share,
		},
		flights: flights.map(({ entity_type, entity_id, ...flight }) => ({
			...flight,
			entityType: entity_type,
			entityId: entity_id,
		})),
	};
}

/** A viewer's limits, or `null` for a 13–17 account, which is never shown one. */
function viewerOf(raw: unknown): PromotionViewer | null {
	const row = ViewerSchema.parse(raw);
	if (row.restricted) return null;
	return {
		personal: row.personal,
		capped: new Set(row.capped),
		muted: new Set(row.muted),
		owners: new Set(row.owners),
	};
}
// #endregion

// #region Dependencies
/** One call of a `marketplace.*` door as the service role. */
export type PromotionDoor = (
	name: string,
	args?: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

const callDoor: PromotionDoor = (name, args) =>
	getServiceClient().schema("marketplace").rpc(name, args);

let door: PromotionDoor = callDoor;
let now: () => number = Date.now;

async function read(name: string, args?: Record<string, unknown>): Promise<unknown> {
	const { data, error } = await door(name, args);
	if (error) throw new Error(`marketplace.${name} failed: ${error.message}`);
	return data;
}

let reported = false;

/** One line per outage, not one per search; a read that works again arms the next. */
function report(error: unknown): void {
	if (reported) return;
	reported = true;
	const reason = error instanceof Error ? error.message : String(error);
	console.warn(`[promotions] promoted slots are unavailable; showing none — ${reason}`);
}
// #endregion

// #region Board
let board: { at: number; value: Promise<PromotionBoard | null> } | null = null;

/**
 * The board, at most {@link BOARD_TTL_MS} old, or `null` when it cannot be read. A failure is kept as long
 * as an answer is, so an outage costs one call each time and not one per search.
 */
export function readBoard(): Promise<PromotionBoard | null> {
	const at = now();
	if (board && at - board.at < BOARD_TTL_MS) return board.value;
	const value = read("promotion_board").then((raw) => {
		const answer = boardOf(raw);
		reported = false;
		return answer;
	}).catch((error) => {
		report(error);
		return null;
	});
	board = { at, value };
	return value;
}

/** Forget the board, so a flight just started or stopped shows on this server at once. */
export function forgetBoard(): void {
	board = null;
}
// #endregion

// #region Viewer
let viewers = viewerCache();

function viewerCache(): ArcCache<PromotionViewer | null> {
	return new ArcCache({ maxEntries: VIEWERS_MAX, ttlMs: BOARD_TTL_MS, now: () => now() });
}

/**
 * What a signed-in person must not be shown, or `null` when they must be shown nothing: a 13–17 account,
 * or limits that could not be read.
 */
export async function readViewer(userId: string): Promise<PromotionViewer | null> {
	try {
		return await viewers.through(
			userId,
			async () => viewerOf(await read("promotion_viewer_state", { p_viewer: userId })),
		);
	} catch (error) {
		report(error);
		return null;
	}
}

/** Forget a viewer's limits, so what they just clicked or hid is gone from their next search. */
export function forgetViewer(userId: string): void {
	viewers.delete(userId);
}
// #endregion

// #region Slot counts
const counts = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | null = null;

/** Add what came of each slot a rail offered. Counts only: no viewer is in them. */
export function countSlots(
	surface: PlacementSurface,
	niche: string,
	outcomes: readonly PromotionSlotOutcome[],
): void {
	if (outcomes.length === 0) return;
	for (const outcome of outcomes) {
		const key = JSON.stringify([surface, niche, outcome]);
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	if (timer) return;
	timer = setTimeout(() => void flushSlots(), SLOT_FLUSH_MS);
	// A count waiting to be sent must never hold a closing process open.
	timer.unref?.();
}

/** Send every counted slot. A batch the database refuses is dropped: it is a count, not a record. */
export async function flushSlots(): Promise<void> {
	if (timer) clearTimeout(timer);
	timer = null;
	const rows = [...counts].map(([key, slots]) => {
		const [surface, niche, outcome] = JSON.parse(key) as [string, string, string];
		return { surface, niche, outcome, slots };
	});
	counts.clear();
	for (let i = 0; i < rows.length; i += SLOT_ROWS_MAX) {
		try {
			await read("record_promotion_slots", { p_rows: rows.slice(i, i + SLOT_ROWS_MAX) });
		} catch (error) {
			report(error);
		}
	}
}
// #endregion

// #region Events
/** One verified card event, in the door's own names. */
export interface PlacementEventRow {
	placement_id: string;
	kind: string;
	tier: string;
	surface: string;
	niche: string;
	similarity: number | null;
	position: number;
	nonce: string;
}

/** Store a visitor's verified events (`null` for a guest); answers how many rows were kept. Throws on failure. */
export async function writeEvents(
	viewerId: string | null,
	sessionId: string,
	events: readonly PlacementEventRow[],
): Promise<number> {
	const answer = await read("record_promotion_events", {
		p_viewer: viewerId,
		p_session: sessionId,
		p_events: events,
	});
	return z.object({ stored: z.number() }).parse(answer).stored;
}
// #endregion

// #region Test seam
/** Replace the doors and the clock, for unit tests only; `null` restores them. Empties every cache. */
export function setPromotionDepsForTesting(
	next: { door?: PromotionDoor; now?: () => number } | null,
): void {
	door = next?.door ?? callDoor;
	now = next?.now ?? Date.now;
	board = null;
	viewers = viewerCache();
	counts.clear();
	if (timer) clearTimeout(timer);
	timer = null;
	reported = false;
}
// #endregion
