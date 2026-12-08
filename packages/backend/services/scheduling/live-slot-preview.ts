import type { SupabaseClient } from "supabaseClient";
import type { PublicCallOffer } from "@projective/types/scheduling";
import { getAnonClient } from "../../core/supabase.ts";
import type { ReadActor } from "../read-actor.ts";
import { readPublicCallOffer } from "./live-call-offer.ts";
import { actorScheduleOwner, scheduleOf, sessionServicesOf } from "./live-presets.ts";
import type { ScheduleOwner } from "./live-slots.ts";
import type { PreviewService } from "./slot-preview.ts";

/**
 * live-slot-preview — what "Preview bookable slots" (Decision #702) reads about the OWNER before the
 * slot engine runs: their schedule, the calls they offer, the session services they sell and which
 * presets are live. Read as the signed-in owner (`fn_can_manage_schedule` decides what is theirs),
 * except the call offer, which is read exactly as a visitor reads it — so a paid call that checkout
 * would refuse is not previewed either.
 */

// #region Context
/** Everything about the owner a preview needs, read once per request. */
export interface PreviewContext {
	/** The acting owner's schedule; `null` when they have never saved one. */
	schedule: { owner: ScheduleOwner; timezone: string; published: boolean } | null;
	/** The public call offer; `null` while unpublished or taking no calls. */
	offer: PublicCallOffer | null;
	/** Every Session and Group Session the owner sells, with its preset binding. */
	services: PreviewService[];
	/** The ids of the schedule's live (unarchived) presets — a binding to anything else falls back. */
	livePresetIds: ReadonlySet<string>;
}

/** The preview context of the acting owner. Throws when the database could not answer. */
export async function readPreviewContext(
	actor: ReadActor,
	db: SupabaseClient,
	anon?: SupabaseClient,
): Promise<PreviewContext> {
	const schedule = await scheduleOf(db, actorScheduleOwner(actor));
	if (!schedule) return { schedule: null, offer: null, services: [], livePresetIds: new Set() };
	const owner: ScheduleOwner = {
		type: schedule.owner_type as ScheduleOwner["type"],
		id: schedule.owner_id,
	};
	const [offer, presets, services] = await Promise.all([
		schedule.is_published
			? readPublicCallOffer(anon ?? getAnonClient(), owner)
			: Promise.resolve(null),
		db.schema("scheduling").from("availability_presets").select("id")
			.eq("schedule_id", schedule.id).is("archived_at", null),
		sessionServicesOf(db, schedule),
	]);
	if (offer === undefined) throw new Error("the call offer could not be read");
	if (presets.error) throw new Error(`availability_presets read failed: ${presets.error.message}`);
	return {
		schedule: { owner, timezone: schedule.timezone, published: schedule.is_published },
		offer,
		services: services.map((s) => ({
			slug: s.slug,
			title: s.title,
			presetId: s.availability_preset_id,
		})),
		livePresetIds: new Set(((presets.data ?? []) as Array<{ id: string }>).map((p) => p.id)),
	};
}
// #endregion
