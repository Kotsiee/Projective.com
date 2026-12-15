import type {
	FundingCharge,
	FundPaidRevision,
	PaidRevisionFunding,
	PaidRevisionQuoteQuery,
} from "@projective/types/finance";
import { formatMoney } from "@projective/types/finance";
import { AGE_RESTRICTED, isAgeRestricted } from "../../core/age-gate.ts";
import { businessAuthorityRefusal } from "../../core/business-authority.ts";
import { legalAcceptanceRefusal } from "../../core/legal-gate.ts";
import { spendGateRefusal } from "../../core/spend-gate.ts";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import { getUserClient, isFinanceBackendLive } from "../../core/supabase.ts";
import { moneyWritesLive, moneyWritesOff } from "./money-gate.ts";
import { projectsDb } from "../projects/live-support.ts";
import { touchProjects } from "../projects/freshness.ts";
import type { ResolvedOwner } from "./commerce-owner.ts";
import { fundingChargeFor, fundingQuoteRefusal, lockFundingQuote } from "./funding-charge.ts";
import { heldPrice, type LinePrice, priceRefusal } from "./line-price.ts";
import { PaymentBackendService } from "./PaymentBackendService.ts";

/**
 * revision-purchase — paying for ONE paid revision round (Decision #167), through the basket's
 * `paid_revision` line or straight from the review (Decision #199).
 *
 * Every path ends in `projects.fund_paid_revision`, which locks the round, checks the caller may spend
 * the project client's money, holds the round's escrow from the Available balance and only then sends
 * the work back. The checks here are the ones a caller can see before that door, so a refusal is
 * worded for the buyer instead of arriving as a database sentence; the door re-checks all of them.
 */

// #region Pure gates
/** The project columns that decide who pays for its rounds and in what currency. */
export interface RevisionProjectFact {
	id: string;
	slug: string;
	currency: string;
	client_business_id: string | null;
	owner_user_id: string;
	/** The buyer of a seller-owned service (Decision #427), who pays in place of its owner. */
	client_user_id?: string | null;
}

/** A paid revision round as `projects.stage_revision_requests` stores it. */
export interface RevisionFact {
	id: string;
	status: string;
	price_cents: number | string | null;
	project_stage_id: string;
}

/** A round's facts for a direct payment: its submission, and its stage's current extra-round price. */
export interface RevisionFundingFacts {
	revision: RevisionFact & { submission_id: string | null; request_type: string };
	stage: { id: string; slug: string | null; extra_revision_price_cents: number | string | null };
	project: RevisionProjectFact;
}

/** A refusal the route echoes: an HTTP status and a sentence for the buyer. */
export interface RevisionRefusal {
	status: number;
	message: string;
}

/** What paying for a round holds in escrow: its price and the client's service fee on it. */
function roundHold(revision: Pick<RevisionFact, "price_cents">, currency: string): {
	price: LinePrice;
	holdMinor: number;
} {
	const price = heldPrice([minorOf(revision.price_cents) ?? 0], currency.toUpperCase());
	return { price, holdMinor: price.minor + price.clientFeeMinor };
}

/**
 * Whether this owner is the project's client — its business, else its client person as an individual:
 * a seller-owned service's buyer (Decision #427), else its owner.
 */
export function paysFor(
	project: Pick<RevisionProjectFact, "client_business_id" | "owner_user_id" | "client_user_id">,
	owner: Pick<ResolvedOwner, "ownerType" | "ownerId" | "isEntity">,
): boolean {
	return owner.isEntity
		? owner.ownerType === "business" && project.client_business_id === owner.ownerId
		: !project.client_business_id && (project.client_user_id || project.owner_user_id) === owner.ownerId;
}

function minorOf(value: number | string | null): number | null {
	if (value === null) return null;
	const n = Number(value);
	return Number.isFinite(n) ? n : null;
}

/**
 * Whether a paid revision round can be bought by this owner now — the gates
 * `projects.fund_paid_revision` applies at payment, as far as the basket can see them. The price is the
 * round's own snapshot, taken when the client raised it. `closed` is `null` while it can be bought.
 */
export function revisionPurchase(
	revision: Pick<RevisionFact, "status" | "price_cents">,
	project: Pick<RevisionProjectFact, "client_business_id" | "owner_user_id" | "client_user_id" | "currency">,
	owner: Pick<ResolvedOwner, "ownerType" | "ownerId" | "isEntity">,
): { price: LinePrice | null; closed: string | null } {
	const minor = minorOf(revision.price_cents);
	const price = minor !== null && minor > 0 ? heldPrice([minor], project.currency) : null;
	const closed = !paysFor(project, owner)
		? "Pay for this revision from the account that owns its project."
		: revision.status !== "awaiting_payment"
		? "This revision is no longer waiting for payment."
		: !price
		? "This revision isn't priced."
		: priceRefusal(price);
	return { price, closed };
}

/**
 * Whether a direct payment for this round (Decision #199) may go ahead: the round belongs to the
 * route's project, stage and submission, it is still awaiting payment at the stage's current
 * extra-round price, and what it holds (that price with the client's service fee) is the figure the payer
 * was shown. `null` when it may.
 */
export function revisionFundingCheck(
	facts: RevisionFundingFacts,
	input: Pick<
		FundPaidRevision,
		"projectId" | "stageId" | "submissionId" | "expectedAmountMinor" | "currency"
	>,
): RevisionRefusal | null {
	const { revision, stage, project } = facts;
	const projectMatches = input.projectId === project.id || input.projectId === project.slug;
	const stageMatches = input.stageId === stage.id || input.stageId === stage.slug;
	if (
		!projectMatches || !stageMatches || revision.project_stage_id !== stage.id ||
		revision.submission_id !== input.submissionId
	) {
		return { status: 404, message: "We couldn't find that revision — it may have been withdrawn." };
	}
	if (revision.request_type !== "paid_revision" || revision.status !== "awaiting_payment") {
		return { status: 409, message: "This revision is no longer waiting for payment." };
	}
	const price = minorOf(revision.price_cents);
	if (price === null || price <= 0) return { status: 409, message: "This revision isn't priced." };
	if (price !== minorOf(stage.extra_revision_price_cents)) {
		return {
			status: 409,
			message: "This stage's revision price changed since the round was raised — buy the revision again.",
		};
	}
	const currency = project.currency.toUpperCase();
	const hold = roundHold(revision, currency);
	const below = priceRefusal(hold.price);
	if (below) return { status: 409, message: below };
	if (input.expectedAmountMinor !== hold.holdMinor || input.currency.toUpperCase() !== currency) {
		return {
			status: 409,
			message: `This revision now costs ${
				formatMoney(hold.holdMinor, currency)
			}. Review it and try again.`,
		};
	}
	return null;
}

/** The buyer-facing refusal for an error `projects.fund_paid_revision` raised. */
export function walletFundingRefusal(
	error: { code?: string; message: string; details?: string | null },
): RevisionRefusal {
	if (isAgeRestricted(error)) return { status: AGE_RESTRICTED.status, message: AGE_RESTRICTED.message };
	// KYB, the payer's envelope, the approval threshold — the business spend gate (BB3).
	const spend = spendGateRefusal(error);
	if (spend) return { status: spend.status, message: spend.message };
	const said = error.message.replace(/\s+/g, " ").trim().slice(0, 300);
	switch (error.code) {
		case "PF402":
			return {
				status: 402,
				message: /spending limit/.test(said)
					? "This would exceed your spending limit on the business wallet."
					: "Your wallet's available balance doesn't cover this revision — pay by card instead.",
			};
		case "42501":
			return { status: 403, message: said || "You can't pay for this revision." };
		case "P0002":
			return { status: 404, message: "We couldn't find that revision — it may have been withdrawn." };
		case "PC409":
			return { status: 409, message: said || "This revision can no longer be paid for." };
		case "23514":
			return { status: 409, message: "This ticket has nobody to pay for the revision yet." };
		default:
			return { status: 500, message: "That didn't go through. Try again in a moment." };
	}
}
// #endregion

// #region Reads
/**
 * The round, its stage and its project, read as the caller through RLS (`View revisions`: review
 * authority, the assignee, the submitter). A round the caller cannot see reads as `null`.
 */
async function readFundingFacts(
	actor: ReadActor & { accessToken: string },
	revisionId: string,
): Promise<RevisionFundingFacts | null> {
	const db = projectsDb(actor);
	const round = await db.from("stage_revision_requests")
		.select("id, status, price_cents, project_stage_id, submission_id, request_type")
		.eq("id", revisionId).maybeSingle();
	if (round.error) throw new Error(`projects.stage_revision_requests read failed: ${round.error.message}`);
	const revision = round.data as RevisionFundingFacts["revision"] | null;
	if (!revision) return null;

	const stageRead = await db.from("project_stages")
		.select("id, slug, project_id, extra_revision_price_cents")
		.eq("id", revision.project_stage_id).maybeSingle();
	if (stageRead.error) throw new Error(`projects.project_stages read failed: ${stageRead.error.message}`);
	const stage = stageRead.data as (RevisionFundingFacts["stage"] & { project_id: string }) | null;
	if (!stage) return null;

	const projectRead = await db.from("projects")
		.select("id, slug, currency, client_business_id, owner_user_id, client_user_id")
		.eq("id", stage.project_id).maybeSingle();
	if (projectRead.error) throw new Error(`projects.projects read failed: ${projectRead.error.message}`);
	const project = projectRead.data as RevisionProjectFact | null;
	return project ? { revision, stage, project: { ...project, currency: project.currency ?? "USD" } } : null;
}
// #endregion

// #region Direct payment
/** Why a round's conversion quote can no longer be used: the dialog re-reads and the payer confirms. */
const QUOTE_REFRESHED =
	"The exchange rate for this revision has been refreshed. Review the new figure, then pay.";

/** Whether a door refused the conversion quote itself: used, expired, or not this round's. */
function isQuoteRefusal(error: { code?: string; message: string }): boolean {
	return (error.code === "PC409" && /^quote_(used|expired|invalid)/.test(error.message)) ||
		(error.code === "22023" && error.message.startsWith("fxQuoteId:"));
}

/**
 * The quote a round paid in the payer's own currency (Decision #436) is paid on, locked by this commit
 * at the charge they confirmed (`expectedCharge`; Decision #730): `funding` for the wallet route,
 * `escrow_lock` for the card's (with its attempt key, so a retried press replays its bound quote).
 * `quote: null` when the round is paid in the project's own currency.
 */
async function roundQuote(
	input: FundPaidRevision,
	facts: RevisionFundingFacts,
	purpose: "funding" | "escrow_lock",
	actor: ReadActor,
): Promise<
	| { ok: true; quote: { id: string; fromMinor: number; fromCurrency: string } | null }
	| { ok: false; refused: ServiceResult<PaidRevisionFunding> }
> {
	const confirmed = input.expectedCharge ?? null;
	const { project, revision } = facts;
	const hold = roundHold(revision, project.currency);
	if (!confirmed || confirmed.currency.toUpperCase() === project.currency.toUpperCase()) {
		return { ok: true, quote: null };
	}
	const lock = await lockFundingQuote({
		payer: project.client_business_id
			? { scope: "business", id: project.client_business_id }
			: { scope: "personal", id: project.client_user_id || project.owner_user_id },
		listed: {
			minor: hold.holdMinor,
			currency: project.currency,
			clientFeeMinor: hold.price.clientFeeMinor,
		},
		refTable: "revisions",
		refId: revision.id,
		confirmed,
		purpose,
		...(purpose === "escrow_lock" ? { attemptKey: input.idempotencyKey } : {}),
	}, actor);
	const refusal = fundingQuoteRefusal(lock);
	if (refusal || !lock.ok) {
		return {
			ok: false,
			refused: refusal
				? fail(refusal.status, { message: refusal.message, details: refusal.details })
				: fail(409, { message: QUOTE_REFRESHED }),
		};
	}
	return { ok: true, quote: lock.quote };
}

async function fundByCard(
	input: FundPaidRevision,
	facts: RevisionFundingFacts,
	actor: ReadActor,
): Promise<ServiceResult<PaidRevisionFunding>> {
	// Paid in the payer's own currency (Decision #436): the card is charged the quote this press locks,
	// which `begin_card_payment` holds it to, and settlement converts it before the round's escrow is held.
	const converted = await roundQuote(input, facts, "escrow_lock", actor);
	if (!converted.ok) return converted.refused;
	const held = converted.quote;
	const begun = await PaymentBackendService.createPaidRevisionIntent({
		projectId: facts.project.id,
		stageId: facts.stage.id,
		revisionId: facts.revision.id,
		expectedAmountMinor: held ? held.fromMinor : input.expectedAmountMinor,
		currency: held ? held.fromCurrency : input.currency,
		fxQuoteId: held ? held.id : null,
		legalAcceptance: input.legalAcceptance ?? null,
		idempotencyKey: input.idempotencyKey,
	}, actor);
	if (!begun.ok || !begun.data) {
		return fail(begun.status, { message: begun.message, errors: begun.errors, details: begun.details });
	}
	return ok({ method: "card", revisionId: facts.revision.id, handoff: begun.data }, {
		message: "Confirm the card to pay for the revision.",
	});
}

async function fundFromWallet(
	input: FundPaidRevision,
	facts: RevisionFundingFacts,
	actor: ReadActor & { accessToken: string },
): Promise<ServiceResult<PaidRevisionFunding>> {
	if (!moneyWritesLive()) return moneyWritesOff();
	// Paid in the payer's own currency (Decision #436): the quote this press locks converts their money
	// and the round is held from the result in one transaction.
	const converted = await roundQuote(input, facts, "funding", actor);
	if (!converted.ok) return converted.refused;
	const fxQuoteId = converted.quote?.id ?? null;
	const { data, error } = fxQuoteId
		? await getUserClient(actor.accessToken).schema("finance").rpc("fund_with_conversion", {
			p_fx_quote_id: fxQuoteId,
			p_project_id: facts.project.id,
			p_stage_id: facts.stage.id,
			p_ticket_id: null,
			p_revision_id: facts.revision.id,
			p_legal: input.legalAcceptance ?? null,
		})
		: await projectsDb(actor).rpc("fund_paid_revision", {
			p_revision_id: facts.revision.id,
			p_legal: input.legalAcceptance ?? null,
		});
	if (error) {
		if (fxQuoteId && isQuoteRefusal(error)) return fail(409, { message: QUOTE_REFRESHED });
		const legal = legalAcceptanceRefusal(error);
		if (legal) return fail(legal.status, { message: legal.message, details: legal.details });
		const authority = businessAuthorityRefusal(error);
		if (authority) {
			return fail(authority.status, { message: authority.message, details: authority.details });
		}
		const refused = walletFundingRefusal(error);
		if (refused.status === 500) console.error("[revision-purchase:wallet]", error.code, error.message);
		return fail(refused.status, { message: refused.message });
	}
	const escrowId = (data as { escrow_id?: string | null } | null)?.escrow_id ?? null;
	// The freelancer's next read shows the round paid for (ST6).
	await touchProjects([facts.project.slug]);
	return ok({ method: "wallet", revisionId: facts.revision.id, escrowId }, {
		message: "Revision paid for from your wallet — the work is back with the freelancer.",
	});
}

/** The thin `POST …/submissions/:submissionId/paid-revision/fund` route's service (Decision #199). */
export class RevisionPurchaseBackendService {
	/**
	 * Pay for one paid revision round straight from the review. `wallet` holds the round's escrow from
	 * the payer's Available balance now (`projects.fund_paid_revision`); `card` answers with a
	 * PaymentIntent whose signed webhook credits the payer's wallet and runs the same function as the
	 * payer. Nothing is sent back to the freelancer until that hold succeeds. A wallet retry after a
	 * success is refused 409 by the function's own status check, so it never holds twice.
	 */
	static async fundPaidRevision(
		input: FundPaidRevision,
		actor: ReadActor,
	): Promise<ServiceResult<PaidRevisionFunding>> {
		if (!canReadLive(actor)) return fail(401, { message: "Sign in to pay for this revision." });
		if (!moneyWritesLive()) return moneyWritesOff();
		try {
			const facts = await readFundingFacts(actor, input.revisionId);
			if (!facts) {
				return fail(404, { message: "We couldn't find that revision — it may have been withdrawn." });
			}
			const refusal = revisionFundingCheck(facts, input);
			if (refusal) return fail(refusal.status, { message: refusal.message });
			return input.method === "card"
				? await fundByCard(input, facts, actor)
				: await fundFromWallet(input, facts, actor);
		} catch (error) {
			console.error("[revision-purchase:fund]", error instanceof Error ? error.message : error);
			return fail(503, { message: "We couldn't reach this revision just now. Try again in a moment." });
		}
	}

	/**
	 * What paying for one round straight from the review charges its payer (Decision #436): the round's
	 * price with the client's service fee, or that figure in their billing currency through the preview door unless `payIn` names the
	 * project's. A read: it writes nothing, and the figure is indicative until the payer's press locks it
	 * (Decision #730). Every gate the payment applies is checked first.
	 */
	static async quote(
		query: PaidRevisionQuoteQuery,
		actor: ReadActor,
	): Promise<ServiceResult<{ funding: FundingCharge }>> {
		if (!canReadLive(actor)) return fail(401, { message: "Sign in to pay for this revision." });
		if (!isFinanceBackendLive()) {
			return fail(503, { message: "Paying for revisions isn't connected in this environment." });
		}
		try {
			const facts = await readFundingFacts(actor, query.revisionId);
			if (!facts) {
				return fail(404, { message: "We couldn't find that revision — it may have been withdrawn." });
			}
			const { project, revision } = facts;
			const hold = roundHold(revision, project.currency);
			const refusal = revisionFundingCheck(facts, {
				...query,
				expectedAmountMinor: hold.holdMinor,
				currency: project.currency,
			});
			if (refusal) return fail(refusal.status, { message: refusal.message });
			const funding = await fundingChargeFor({
				payer: project.client_business_id
					? { scope: "business", id: project.client_business_id }
					: { scope: "personal", id: project.client_user_id || project.owner_user_id },
				listed: {
					minor: hold.holdMinor,
					currency: project.currency,
					clientFeeMinor: hold.price.clientFeeMinor,
				},
				refTable: "revisions",
				refId: revision.id,
				payIn: query.payIn ?? null,
			}, actor);
			return ok({ funding });
		} catch (error) {
			console.error("[revision-purchase:quote]", error instanceof Error ? error.message : error);
			return fail(503, { message: "We couldn't reach this revision just now. Try again in a moment." });
		}
	}
}
// #endregion
