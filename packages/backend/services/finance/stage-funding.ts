import {
	type FundingCharge,
	type ReservationRefund,
	type ReservationRefundBody,
	sameCurrencyMoney,
	type StageFundingQuote,
	type StageFundingQuoteQuery,
	type TicketFundingQuote,
} from "@projective/types/finance";
import { fundingChargeFor, listedCharge } from "./funding-charge.ts";
import { getUserClient, isFinanceBackendLive } from "../../core/supabase.ts";
import { refuseFixtures } from "../../core/fixture-road.ts";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import { refuseUnlessMoneyLive } from "./money-gate.ts";
import { touchProjects } from "../projects/freshness.ts";
import { ProjectBackendService } from "../projects/ProjectBackendService.ts";
import { belowMinimumSentence } from "./line-price.ts";
import { type DbResult, refusalOf } from "./live-payments.ts";
import { fixtureTicketQuote, readTicketFundingQuote, resolveTicketRefs } from "./ticket-funding.ts";

/**
 * stage-funding — what funding one stage takes, read before anything commits (Decision #197).
 *
 * `projects.get_stage_funding_quote` runs under the caller's own token, so the payer rule, the priced
 * set (`projects.fn_stage_funding_need`, the definition `fund_stage` holds by and
 * `begin_card_payment` charges by) and the paying wallet's balance are the database's, never
 * re-derived here. The wallet's Fund a stage and the board's Fund stage both read it. Its amount is the
 * whole hold: each ticket's price, any deadline bonus and the client's service fee (Decision #764).
 */

type Row = Record<string, unknown>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function int(value: unknown): number {
	const n = typeof value === "string" ? Number(value) : value;
	return typeof n === "number" && Number.isFinite(n) ? Math.trunc(n) : 0;
}

/** One `get_stage_funding_quote` answer onto {@link StageFundingQuote}. */
export function stageFundingQuoteOf(row: Row, projectId: string): StageFundingQuote {
	return {
		projectId,
		stageId: String(row.stage_id),
		stageName: String(row.stage_name ?? "Stage").slice(0, 120),
		stageStatus: String(row.stage_status ?? "").slice(0, 20),
		fundable: row.fundable === true,
		ticketCount: Math.max(0, int(row.ticket_count)),
		unpricedCount: Math.max(0, int(row.unpriced_count)),
		amountMinor: Math.max(0, int(row.amount_cents)),
		clientFeeMinor: Math.max(0, int(row.client_fee_cents)),
		currency: String(row.currency ?? "USD").toUpperCase(),
		payer: {
			scope: row.payer_scope === "business" ? "business" : "personal",
			id: String(row.payer_id),
		},
		walletBalanceMinor: int(row.wallet_balance_cents),
	};
}

/**
 * Why the stage cannot be funded at its prices, or `null`: its cheapest ticket is priced below the
 * lowest price work can be funded at, which `fund_stage` refuses (`below_minimum`).
 */
export function stageBelowMinimum(row: Row): string | null {
	const lowest = int(row.lowest_price_cents);
	if (lowest <= 0 || lowest >= int(row.min_stage_price_cents)) return null;
	return belowMinimumSentence(String(row.currency ?? "USD"));
}

/** One stage's `get_stage_funding_quote` row, as the caller. */
async function readStageFundingRow(
	accessToken: string,
	projectId: string,
	stageId: string,
): Promise<DbResult<Row>> {
	const { data, error } = await getUserClient(accessToken).schema("projects").rpc(
		"get_stage_funding_quote",
		{
			p_project_id: projectId,
			p_stage_id: stageId,
		},
	);
	if (error) return { ok: false, refusal: refusalOf(error, "get_stage_funding_quote") };
	return { ok: true, value: data as Row };
}

/** Quote one stage by its row ids, as the caller. */
export async function readStageFundingQuote(
	accessToken: string,
	projectId: string,
	stageId: string,
): Promise<DbResult<StageFundingQuote>> {
	const read = await readStageFundingRow(accessToken, projectId, stageId);
	return read.ok ? { ok: true, value: stageFundingQuoteOf(read.value, projectId) } : read;
}

/** A project's `prj-…` slug and a stage's `stg-…` slug (or row id) as row ids, under RLS; `null` when either is not visible. */
export async function resolveStageRefs(
	accessToken: string,
	projectSlug: string,
	stageRef: string,
): Promise<{ projectId: string; stageId: string } | null> {
	const db = getUserClient(accessToken).schema("projects");
	const project = await db.from("projects").select("id").eq("slug", projectSlug).maybeSingle();
	if (project.error) throw new Error(`projects.projects read failed: ${project.error.message}`);
	if (!project.data) return null;
	const projectId = (project.data as { id: string }).id;
	const stage = await db.from("project_stages").select("id")
		.eq("project_id", projectId)
		.eq(UUID.test(stageRef) ? "id" : "slug", stageRef)
		.maybeSingle();
	if (stage.error) throw new Error(`projects.project_stages read failed: ${stage.error.message}`);
	if (!stage.data) return null;
	return { projectId, stageId: (stage.data as { id: string }).id };
}

/** The thin `GET /api/finance/escrow/quote` route's service. */
export class StageFundingBackendService {
	/**
	 * The payer's quote for one stage, with what funding it charges them (Decision #436): in their own
	 * currency through locked quotes when it differs from the project's, unless `payIn` names the
	 * project's. Only a stage that can be funded now is converted. `belowMinimum` says why its prices
	 * are too low to fund, or is `null`. 401 signed out, 503 where the finance backend is not live, 404
	 * for a project or stage the caller cannot see, 403 for someone who may not fund it.
	 */
	static async quote(
		query: StageFundingQuoteQuery,
		actor: ReadActor,
	): Promise<
		ServiceResult<
			{ quote: StageFundingQuote; funding: FundingCharge; belowMinimum: string | null }
		>
	> {
		if (!canReadLive(actor)) return fail(401, { message: "Sign in to fund this stage." });
		if (!isFinanceBackendLive()) {
			return fail(503, { message: "Stage funding isn't connected in this environment." });
		}
		try {
			const refs = await resolveStageRefs(actor.accessToken, query.project, query.stage);
			if (!refs) return fail(404, { message: "That stage wasn't found." });
			const quoted = await readStageFundingRow(actor.accessToken, refs.projectId, refs.stageId);
			if (!quoted.ok) {
				return fail(quoted.refusal.status, {
					message: quoted.refusal.message,
					details: quoted.refusal.details,
				});
			}
			const quote = stageFundingQuoteOf(quoted.value, refs.projectId);
			const belowMinimum = stageBelowMinimum(quoted.value);
			const listed = {
				minor: quote.amountMinor,
				currency: quote.currency,
				clientFeeMinor: quote.clientFeeMinor,
			};
			const fundable = quote.fundable && quote.unpricedCount === 0 && quote.amountMinor > 0 &&
				belowMinimum === null;
			const funding = fundable
				? await fundingChargeFor({
					payer: quote.payer,
					listed,
					refTable: "project_stages",
					refId: quote.stageId,
					payIn: query.payIn ?? null,
					listedAvailableMinor: quote.walletBalanceMinor,
				}, actor)
				: listedCharge(listed, quote.walletBalanceMinor);
			return ok({ quote, funding, belowMinimum });
		} catch (error) {
			console.error("[stage-funding:quote]", error instanceof Error ? error.message : error);
			return fail(503, {
				message: "We couldn't read this stage's funding just now. Try again in a moment.",
			});
		}
	}

	/**
	 * The payer's quote for one ticket (Decision #428): its stages in order at its own prices, the one
	 * paid now, the prepaid refund window and the paying wallet. 401 signed out, 404 for a project or
	 * ticket the caller cannot see, 403 for someone who may not fund it. Without a live finance backend
	 * it answers the dev fixture from the stub board.
	 */
	static async quoteTicket(
		query: { project: string; ticket: string },
		actor: ReadActor,
	): Promise<ServiceResult<{ quote: TicketFundingQuote }>> {
		if (!actor.userId) return fail(401, { message: "Sign in to fund this ticket." });
		if (!isFinanceBackendLive()) {
			const closed = refuseFixtures("finance");
			if (closed) return closed;
			const read = await ProjectBackendService.ticket(query.ticket, actor);
			if (!read.ok || !read.data) {
				return fail(read.status === 401 ? 401 : 404, { message: "That ticket wasn't found." });
			}
			const { page, card } = read.data;
			const engagement = page.engagementKind === "service" ? "service" : "project";
			return ok({ quote: fixtureTicketQuote(card, engagement, page.projectId) });
		}
		if (!canReadLive(actor)) return fail(401, { message: "Sign in to fund this ticket." });
		try {
			const refs = await resolveTicketRefs(actor.accessToken, query.project, query.ticket);
			if (!refs) return fail(404, { message: "That ticket wasn't found." });
			const quoted = await readTicketFundingQuote(actor.accessToken, refs.projectId, refs.ticketId);
			if (!quoted.ok) {
				return fail(quoted.refusal.status, {
					message: quoted.refusal.message,
					details: quoted.refusal.details,
				});
			}
			return ok({ quote: quoted.value });
		} catch (error) {
			console.error("[stage-funding:quote-ticket]", error instanceof Error ? error.message : error);
			return fail(503, {
				message: "We couldn't read this ticket's funding just now. Try again in a moment.",
			});
		}
	}

	/**
	 * The payer takes one prepaid stage of a ticket back while the ticket has not reached it (Decision
	 * #556 (d)): `projects.refund_ticket_stage_reservation` returns the reservation to the paying
	 * wallet, whole and fee-free. 401 signed out, 503 with the money switch off, 404 for a ticket the
	 * caller cannot see, 403 for someone who may not fund it, 409 when the stage is no longer only
	 * prepaid (the ticket reached it, or it already came back).
	 */
	static async refundReservation(
		body: ReservationRefundBody,
		actor: ReadActor | null,
	): Promise<ServiceResult<{ refund: ReservationRefund }>> {
		const signedOut = "Sign in to refund a prepaid stage.";
		const refused = refuseUnlessMoneyLive<{ refund: ReservationRefund }>(actor, signedOut);
		if (refused) return refused;
		if (!actor || !canReadLive(actor)) return fail(401, { message: signedOut });
		try {
			const refs = await resolveTicketRefs(actor.accessToken, body.project, body.ticket);
			if (!refs) return fail(404, { message: "That ticket wasn't found." });
			const { data, error } = await getUserClient(actor.accessToken).schema("projects").rpc(
				"refund_ticket_stage_reservation",
				{ p_ticket_id: refs.ticketId, p_stage_id: body.stageId },
			);
			if (error) {
				const refusal = refusalOf(error, "refund_ticket_stage_reservation");
				return fail(refusal.status, { message: refusal.message, details: refusal.details });
			}
			const row = (data ?? {}) as Row;
			// Both parties' boards show the stage given back on their next read (ST6).
			await touchProjects([body.project]);
			return ok({
				refund: {
					ticketId: String(row.ticket_id ?? refs.ticketId),
					stageId: String(row.stage_id ?? body.stageId),
					amount: sameCurrencyMoney(
						Math.max(0, int(row.amount_cents)),
						String(row.currency ?? "USD").toUpperCase(),
					),
				},
			});
		} catch (error) {
			console.error(
				"[stage-funding:refund-reservation]",
				error instanceof Error ? error.message : error,
			);
			return fail(503, {
				message: "We couldn't refund that stage just now. Nothing moved. Try again in a moment.",
			});
		}
	}
}
