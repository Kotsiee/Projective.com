import { z } from "zod";
import { CallType } from "./calls.ts";
import { SlotGridSchema } from "./booking.ts";
import { SavePresetInputSchema } from "./presets.ts";

/**
 * scheduling.slot-preview — "Preview bookable slots" on the Availability studio (Decision #702): the
 * request that asks the server's slot engine what a booker would be offered for an UNSAVED template,
 * and the answer it gives.
 *
 * The draft travels exactly as Save sends it ({@link SavePresetInputSchema}), so the preview and the
 * save are judged by one schema and one evaluator: a template Save would refuse is refused here with
 * the same sentence, and a template Save would accept is previewed as it would be stored. The answer
 * carries a real {@link SlotGridSchema} — the projection the Book modal and the discovery-call
 * handshake draw — so the studio never re-derives which minutes are offerable.
 *
 * Who books is the server's to say: a default template is booked by the host's calls and by every
 * session service that follows it, any other template only by the services bound to it, and a
 * template nothing books against has no grid at all ({@link SlotPreview.note} says why).
 */

// #region Booker
/**
 * The booking a preview is drawn for: one flavour of discovery call, or one session listing (by its
 * `svc-` slug). Its slot length, block and seats are always the server's reading — never sent.
 */
export const SlotPreviewBookerSchema = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("call"), callType: CallType }),
	z.object({ kind: z.literal("service"), listingId: z.string().min(1).max(64) }),
]);
export type SlotPreviewBooker = z.infer<typeof SlotPreviewBookerSchema>;

/** The stable key of a booker — what the studio's picker holds and sends back. */
export function slotPreviewKey(booker: SlotPreviewBooker): string {
	return booker.kind === "call" ? `call:${booker.callType}` : `service:${booker.listingId}`;
}

/** One way the template is booked once saved, as the picker lists it. */
export const SlotPreviewOptionSchema = z.object({
	key: z.string().min(1).max(80),
	booker: SlotPreviewBookerSchema,
	/** "Free call", "Paid call", or the service's title. */
	label: z.string().min(1).max(160),
});
export type SlotPreviewOption = z.infer<typeof SlotPreviewOptionSchema>;
// #endregion

// #region Request
/** The widest window one preview read draws: three weeks, the Week canvas's block plus its overscan. */
export const SLOT_PREVIEW_MAX_DAYS = 21;

/**
 * `POST /api/scheduling/presets/preview`. `from` is the first day to draw (epoch ms) and `days` how
 * many; the rail starts no earlier than the notice floor, as a booker's does. `booker` absent (or one
 * the template is not booked by) draws the first way it is booked.
 */
export const SlotPreviewInputSchema = z.object({
	draft: SavePresetInputSchema,
	from: z.number().int(),
	days: z.number().int().min(1).max(SLOT_PREVIEW_MAX_DAYS).default(7),
	/** The zone days are bucketed in; absent, the schedule's own. */
	timezone: z.string().max(60).optional(),
	booker: SlotPreviewBookerSchema.nullable().default(null),
});
export type SlotPreviewInput = z.infer<typeof SlotPreviewInputSchema>;
// #endregion

// #region Answer
/**
 * What a preview answers. `grid` is `null` exactly when nothing books against the template (or the
 * schedule takes no bookings at all), and `note` then says why; with a grid, `note` carries a caveat
 * the slots alone cannot show, or `null`.
 */
export const SlotPreviewSchema = z.object({
	/** Every way the template is booked once saved, calls first, then services by title. */
	options: z.array(SlotPreviewOptionSchema).max(64),
	/** The {@link SlotPreviewOption.key} the grid is drawn for; `null` with no grid. */
	chosen: z.string().max(80).nullable(),
	grid: SlotGridSchema.nullable(),
	note: z.string().max(240).nullable(),
});
export type SlotPreview = z.infer<typeof SlotPreviewSchema>;
// #endregion
