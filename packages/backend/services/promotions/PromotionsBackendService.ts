import { actingUserId } from "../../core/acting-user.ts";
import { serverEnv } from "../../core/env.ts";
import { refuseFixtures } from "../../core/fixture-road.ts";
import { SlidingWindowLimiter } from "../../core/rate-limit.ts";
import { getUserClient, isExploreBackendLive } from "../../core/supabase.ts";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import { type PromotionReport, PromotionReportSchema } from "@projective/types/catalogue";
import {
	type PromotionEventBatch,
	PromotionEventBatchSchema,
	type PromotionPreference,
	type PromotionPreferenceInput,
} from "@projective/types/explore";
import {
	forgetViewer,
	type PlacementEventRow,
	readBoard,
	readViewer,
	writeEvents,
} from "./placement-board.ts";
import { type PlacementClaims, placementTokenKey, readPlacementToken } from "./placement-token.ts";

/** A page reports its cards once, plus a click or a hide; 60 batches a minute is well above that. */
const batchLimiter = new SlidingWindowLimiter({ max: 60, windowMs: 60_000 });

/** The report's window when none is asked for, and the longest it covers. */
const REPORT_DAYS = 28;
const REPORT_DAYS_MAX = 90;

/**
 * PromotionsBackendService — the fat half of promoted-card measurement, the viewer's choice about it, and
 * the operator report (Decision #770).
 *
 * {@link record} is what `POST /api/explore/promotions` hands the browser's beacons to. The browser names
 * each card only by the token the server signed for it, and the viewer is the one their access token
 * proves, so neither the flight, the reason it was shown nor the person can be made up. Whether a click
 * counts towards the flight is the database's decision (`marketplace.record_promotion_events`).
 */
export class PromotionsBackendService {
	/**
	 * Store what a visitor did with the promoted cards they were shown. A card drawn while signed out is
	 * recorded as a guest's even if they have since signed in; one drawn for somebody else, altered or
	 * lapsed is dropped. `422` malformed, `429` rate limited, `503` unreachable; a beacon reads none of them.
	 */
	static async record(
		input: unknown,
		actor: ReadActor,
	): Promise<ServiceResult<{ accepted: number }>> {
		const parsed = PromotionEventBatchSchema.safeParse(input);
		if (!parsed.success) return fail(422, { message: "Invalid event batch." });
		const batch = parsed.data;
		if (!batchLimiter.take(actor.userId || batch.sessionId).allowed) {
			return fail(429, { message: "Too many promotion events." });
		}
		if (!isExploreBackendLive()) {
			return refuseFixtures("promotions") ?? ok({ accepted: 0 }, { status: 202 });
		}
		const root = serverEnv().supabaseServiceRoleKey;
		if (!root) return ok({ accepted: 0 }, { status: 202 });

		const acting = actor.userId ? await actingUserId(actor) : null;
		const viewerId = acting?.ok ? acting.userId : null;
		const { own, guest } = await verified(batch, viewerId, await placementTokenKey(root));
		try {
			const stored = viewerId && own.length > 0
				? await writeEvents(viewerId, batch.sessionId, own)
				: 0;
			const unnamed = guest.length > 0 ? await writeEvents(null, batch.sessionId, guest) : 0;
			if (viewerId && own.length > 0) forgetViewer(viewerId);
			return ok({ accepted: stored + unnamed }, { status: 202 });
		} catch (error) {
			console.error("[promotions] card events were not stored", error);
			return fail(503, { message: "Promotion events could not be stored." });
		}
	}

	/**
	 * Whether the acting person's own activity may choose the promoted listings on their Explore home.
	 * `offered` is false while `promo_personal_enabled` is off, and for a 13–17 account.
	 */
	static async preference(actor: ReadActor): Promise<ServiceResult<PromotionPreference>> {
		const acting = await actingUserId(actor);
		if (!acting.ok) return fail(401, { message: "Sign in to see your promotion choices." });
		if (!isExploreBackendLive()) {
			return refuseFixtures("promotions") ?? ok({ offered: false, personalised: true });
		}
		const board = await readBoard();
		if (!board) return fail(503, { message: "We couldn't load your choice just now." });
		if (!board.dials.personal) return ok({ offered: false, personalised: true });
		const viewer = await readViewer(acting.userId);
		return ok({ offered: viewer !== null, personalised: viewer?.personal ?? true });
	}

	/** Save that choice on the person's own preferences row; it applies from their next page. */
	static async savePreference(
		input: PromotionPreferenceInput,
		actor: ReadActor,
	): Promise<ServiceResult<PromotionPreference>> {
		if (!canReadLive(actor)) return fail(401, { message: "Sign in to change this." });
		const { data, error } = await getUserClient(actor.accessToken).schema("org")
			.from("user_preferences")
			.upsert(
				{ user_id: actor.userId, personalised_promotions: input.personalised },
				{ onConflict: "user_id" },
			)
			.select("personalised_promotions")
			.maybeSingle();
		if (error || !data) {
			console.error("[promotions] a promotion choice was not saved", error);
			return fail(503, { message: "Your choice couldn't be saved. Try again." });
		}
		forgetViewer(actor.userId);
		return ok({
			offered: true,
			personalised: (data as { personalised_promotions: boolean }).personalised_promotions,
		});
	}

	/**
	 * How promoted placements are doing over the last `days` days: fill, clicks, what did not count and
	 * why, flights, niches and money. Read as the signed-in operator; the database answers anybody else with
	 * a refusal, which is a 404 here so the page gives nothing away.
	 */
	static async report(
		input: { days?: number },
		actor: ReadActor,
	): Promise<ServiceResult<{ report: PromotionReport }>> {
		if (!canReadLive(actor)) return fail(404, { message: "Not found." });
		const days = Math.min(REPORT_DAYS_MAX, Math.max(1, Math.trunc(input.days ?? REPORT_DAYS)));
		const { data, error } = await getUserClient(actor.accessToken).schema("marketplace").rpc(
			"read_promotion_report",
			{ p_days: days },
		);
		if (error?.code === "42501") return fail(404, { message: "Not found." });
		const report = PromotionReportSchema.safeParse(data);
		if (error || !report.success) {
			console.error("[promotions] the report could not be read", error ?? report.error);
			return fail(503, { message: "The promotions report is unavailable right now." });
		}
		return ok({ report: report.data });
	}
}

// #region Verifying a batch
function rowOf(kind: string, claims: PlacementClaims): PlacementEventRow {
	const { placementId, ...rest } = claims;
	return { placement_id: placementId, kind, ...rest };
}

/** A batch's events whose token checks out, split by who its card was drawn for. */
async function verified(
	batch: PromotionEventBatch,
	viewerId: string | null,
	key: CryptoKey,
): Promise<{ own: PlacementEventRow[]; guest: PlacementEventRow[] }> {
	const own: PlacementEventRow[] = [];
	const guest: PlacementEventRow[] = [];
	for (const { token, kind } of batch.events) {
		const mine = viewerId ? await readPlacementToken(token, viewerId, key) : null;
		if (mine) {
			own.push(rowOf(kind, mine));
			continue;
		}
		const unnamed = await readPlacementToken(token, "", key);
		if (unnamed) guest.push(rowOf(kind, unnamed));
	}
	return { own, guest };
}
// #endregion
