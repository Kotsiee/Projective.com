import type {
	SellerCommissionWindow,
	StandingComponent,
	StandingGate,
	StandingRung,
	WalletFeeTier,
	WalletStanding,
} from "@projective/types/finance";
import {
	type FeeTier,
	formatMoney,
	PLATFORM_FEE_TIERS,
	SellerCommissionSchema,
} from "@projective/types/finance";
import {
	EFFICIENCY_TERMS,
	type EfficiencyRecord,
	type EfficiencyTerm,
	efficiencyTermMeasured,
	STANDING_MIN_DELIVERY_HISTORY,
	STANDING_TERMS,
} from "@projective/types/org";
import { getUserClient } from "../../core/supabase.ts";
import { cachedReference, platformParams } from "../reference-data.ts";
import type { WalletContext } from "./wallet-scope.ts";

/**
 * wallet-standing — the earned Standing rung as the wallet shows it: where the subject sits on the
 * Reliability Index, what each rung earns, what the next one asks for, and what the subject pays.
 *
 * Everything is read: the ladder and its rewards (`org.standing_levels`), the subject's own cached
 * composite (`org.entity_standing`, written by `org.fn_recompute_standing`), the stage commission's
 * brackets (`platform_fee_tiers`), and `finance.get_seller_commission` — the rate the subject's next
 * product sale is charged and the fees their sales recorded (Decision #337, ruling M1). A seller with no
 * row yet is a new seller — rung 1, score 0 — which is the truth, not a placeholder. Standing is earned,
 * can never be bought, and never changes a fee (Decision #764), so nothing here reads a plan.
 */

// #region Reference rows
/** One rung of `org.standing_levels`, as PostgREST returns it (`numeric` as a string). */
interface StandingLevelRow {
	level: number;
	label: string;
	min_score: number | string;
	min_completed_stages: number;
	clearing_days: number;
	earned_placements: number;
}
// #endregion

// #region Stage commission
/** A `[[upper | null, rate], …]` bracket table as `platform_fee_tiers` stores one, or `null`. */
function bracketsOf(value: unknown): FeeTier[] | null {
	if (!Array.isArray(value) || value.length === 0) return null;
	const out: FeeTier[] = [];
	for (const row of value) {
		if (!Array.isArray(row)) return null;
		const [upper, rate] = row as unknown[];
		if (upper !== null && !Number.isSafeInteger(upper)) return null;
		if (!Number.isSafeInteger(rate)) return null;
		out.push([upper as number | null, rate as number]);
	}
	return out;
}

/**
 * The stage commission's brackets stated in the wallet's currency: that currency's own row of
 * `platform_fee_tiers`, else the published table's. A currency the platform sets no brackets for is
 * stated in sterling, the currency they are set in, never in a converted bound nobody is charged by.
 */
export function feeTiersOf(
	param: unknown,
	currency: string,
	money: (minor: number, currency: string) => WalletFeeTier["upTo"],
): WalletFeeTier[] {
	const table = param !== null && typeof param === "object" ? param as Record<string, unknown> : {};
	const shown =
		[currency.trim().toUpperCase(), "GBP"].find((c) =>
			bracketsOf(table[c]) ?? PLATFORM_FEE_TIERS[c]
		) ?? "GBP";
	const tiers = bracketsOf(table[shown]) ?? PLATFORM_FEE_TIERS[shown] ?? [];
	return tiers.map(([upper, rateBp]) => ({
		upTo: upper === null ? null : money(upper, shown),
		rateBp,
	}));
}
// #endregion

// #region Components
/** The dials the breakdown reads: every term's weight, and the minimum history (PM-WP5b, #597 (C)). */
const STANDING_DIALS = [...STANDING_TERMS.map((t) => t.dial), "standing_min_delivery_history"];

/** The Standing row's columns the breakdown reads, as PostgREST returns them (`numeric` as strings). */
export interface StandingBreakdownRow {
	components: Record<string, number | string> | null;
	delivery_samples: number | null;
	on_time_samples: number | null;
	estimate_accuracy: number | string | null;
	load_resilience: number | string | null;
	client_rating_avg?: number | string | null;
	dispute_rate?: number | string | null;
}

/**
 * Every term of the Reliability Index as the wallet explains it, in the order `org.fn_recompute_standing`
 * scores them. The weights are the dials (a missing dial reads its seeded value); each term's stored
 * points are scaled back to a 0–100 score against its share of the weights' total (#597 flag (c)). An
 * efficiency term below the minimum history, or with no evidence in the deliveries, is `baseline`: it
 * scored the platform median, and the surface says "Not enough history yet". Completion, reviews and the
 * dispute-free rate are `empty` while they have no delivery, review or escrow to read. A subject with no
 * row scores 0 on every term, and its efficiency terms are at the baseline.
 */
export function standingComponentsOf(
	row: StandingBreakdownRow | null,
	dials: ReadonlyMap<string, number>,
): StandingComponent[] {
	const weightOf = (dial: string, fallback: number) => Math.max(0, dials.get(dial) ?? fallback);
	const total = STANDING_TERMS.reduce((sum, t) => sum + weightOf(t.dial, t.defaultWeight), 0);
	const minHistory = dials.get("standing_min_delivery_history") ?? STANDING_MIN_DELIVERY_HISTORY;
	const fraction = (value: number | string | null) => value === null ? null : Number(value);
	const record: EfficiencyRecord = {
		deliverySamples: Number(row?.delivery_samples ?? 0),
		onTimeSamples: Number(row?.on_time_samples ?? 0),
		estimateAccuracy: fraction(row?.estimate_accuracy ?? null),
		loadResilience: fraction(row?.load_resilience ?? null),
	};
	// The dispute-free term is 0 points with no escrow, and also when every escrow is disputed (a rate of 1).
	const empty: Partial<Record<string, boolean>> = {
		completion: record.deliverySamples === 0,
		reviews: Number(row?.client_rating_avg ?? 0) === 0,
		dispute_free: Number(row?.components?.dispute_free ?? 0) === 0 &&
			Number(row?.dispute_rate ?? 0) === 0,
	};
	return STANDING_TERMS.map((t) => {
		const weight = weightOf(t.dial, t.defaultWeight);
		const points = Number(row?.components?.[t.key] ?? 0);
		const share = total > 0 ? (weight * 100) / total : 0;
		const scored = share > 0
			? Math.min(100, Math.max(0, Math.round((points / share) * 1000) / 10))
			: 0;
		const efficiency = (EFFICIENCY_TERMS as readonly string[]).includes(t.key);
		return {
			key: t.key,
			label: t.label,
			weight,
			scored,
			baseline: efficiency && !efficiencyTermMeasured(record, t.key as EfficiencyTerm, minHistory),
			empty: scored === 0 && empty[t.key] === true,
		};
	});
}
// #endregion

/**
 * When a person's work in hand should be finished (`org.entity_standing.busy_until`, Decision #769), or
 * `null` with none in hand. A team has no date of its own: its members each hold their own work.
 */
export function busyUntilOf(
	subject: "freelancer" | "team",
	row: { busy_until: string | null } | null,
): string | null {
	return subject === "freelancer" ? row?.busy_until ?? null : null;
}

/**
 * The Standing projection for a seller subject (`freelancer` for a person, `team` for a team vault),
 * with the commission the subject's product sales of the last 12 months recorded.
 * `null` for a subject that carries no Standing — a buyer. The wallet's ledger is not read: a sale's
 * credit is net of its fee and an escrow release pays no commission, so the figures come from the order
 * lines.
 */
export async function standingFor(
	ctx: WalletContext,
	subject: { type: "freelancer" | "team"; id: string },
): Promise<WalletStanding | null> {
	const db = getUserClient(ctx.actor.accessToken);
	const token = ctx.actor.accessToken;
	// The ladder, the dials and the brackets are reference data, held for an hour (`reference-data.ts`);
	// the subject's own row and sales are read every time.
	const [levels, standingRes, salesRes, params] = await Promise.all([
		cachedReference(token, ["org", "standing_levels"], async (ref) => {
			const { data, error } = await ref.schema("org").from("standing_levels")
				.select("level, label, min_score, min_completed_stages, clearing_days, earned_placements")
				.order("level");
			if (error) throw new Error(`org.standing_levels read failed: ${error.message}`);
			return (data ?? []) as StandingLevelRow[];
		}),
		db.schema("org").from("entity_standing")
			.select(
				"level, score, stages_completed, components, delivery_samples, on_time_samples, estimate_accuracy, load_resilience, client_rating_avg, dispute_rate, busy_until",
			)
			.eq("subject_type", subject.type)
			.eq("subject_id", subject.id)
			.maybeSingle(),
		// The commission as `place_wallet_order` charges it: the same resolver, for this subject.
		db.schema("finance").rpc("get_seller_commission", {
			p_subject_type: subject.type,
			p_subject_id: subject.id,
		}),
		// The Standing weights, the minimum history and the brackets: params any signed-in caller may read.
		platformParams(token, [...STANDING_DIALS, "platform_fee_tiers"]),
	]);
	if (standingRes.error) {
		throw new Error(`org.entity_standing read failed: ${standingRes.error.message}`);
	}
	if (salesRes.error) {
		throw new Error(`finance.get_seller_commission failed: ${salesRes.error.message}`);
	}
	const sales = SellerCommissionSchema.parse(salesRes.data);

	const ladder: StandingRung[] = levels.map((l) => ({
		level: Number(l.level),
		label: l.label,
		minScore: Math.round(Number(l.min_score)),
		minStages: Number(l.min_completed_stages),
		clearingDays: Number(l.clearing_days),
		earnedPlacements: Number(l.earned_placements),
	})).slice(0, 5);
	if (ladder.length === 0) return null;

	const row = standingRes.data as
		| (StandingBreakdownRow & {
			level: number;
			score: number | string;
			stages_completed: number;
			busy_until: string | null;
		})
		| null;
	const score = row ? Math.round(Number(row.score) * 10) / 10 : 0;
	const stages = row ? Number(row.stages_completed) : 0;
	const current = ladder.find((r) => r.level === Number(row?.level ?? 1)) ?? ladder[0];
	const next = ladder.find((r) => r.level === current.level + 1) ?? null;

	const scoreToNext = next ? Math.max(0, Math.round((next.minScore - score) * 10) / 10) : 0;
	const stagesToNext = next ? Math.max(0, next.minStages - stages) : 0;
	const blockedBy: StandingGate = !next
		? "none"
		: scoreToNext > 0 && stagesToNext > 0
		? "both"
		: scoreToNext > 0
		? "score"
		: stagesToNext > 0
		? "stages"
		: "none";

	// `components` holds each input's POINT contribution (e.g. 23.5 of its 25); the surface shows how
	// the subject scored on that input, 0–100, and which efficiency terms still read the baseline.
	const dials = new Map<string, number>();
	for (const key of STANDING_DIALS) {
		const value = params[key];
		if (value === null || value === undefined) continue;
		const n = Number(value);
		if (Number.isFinite(n)) dials.set(key, n);
	}
	const components = standingComponentsOf(row, dials);

	// What the trailing year's product sales were charged, summed by the database per currency. Shown in the
	// display currency only when every currency converts: a total that left one out would understate it.
	const windows = sales.currencies;
	const priced = windows.length > 0 && windows.every((w) => ctx.money.canConvert(w.currency));
	const sum = (pick: (w: SellerCommissionWindow) => number | null) =>
		ctx.money.derived(
			windows.reduce((total, w) => total + ctx.money.convertMinor(pick(w) ?? 0, w.currency), 0),
		);

	return {
		subject: subject.type,
		level: current.level,
		label: current.label,
		score,
		stagesCompleted: stages,
		ladder,
		next,
		scoreToNext,
		stagesToNext,
		blockedBy,
		commissionBp: sales.commission_bp,
		feeTiers: feeTiersOf(
			params.platform_fee_tiers,
			ctx.money.display,
			(minor, currency) => ({
				minor,
				currency,
				display: formatMoney(minor, currency, ctx.money.locale),
				origin: null,
			}),
		),
		components,
		busyUntil: busyUntilOf(subject.type, row),
		penaltyPoints: Math.min(100, Math.abs(Number(row?.components?.penalty ?? 0))),
		commissionPaid: priced ? sum((w) => w.fee_minor) : null,
		volumeWindow: priced ? sum((w) => w.paid_minor) : null,
		windowLabel: "Last 12 months",
	};
}
