import {
	DEFAULT_LOCALE,
	type FeeStatement,
	FeeStatementRowSchema,
	type FeeTaxClaims,
	FeeTaxClaimsSchema,
	type FeeTaxSweep,
	formatMoney,
	PLATFORM_FEE_TAX_PARAM,
} from "@projective/types/finance";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import type { ReadActor } from "../read-actor.ts";
import { getServiceClient, getUserClient, isFinanceBackendLive } from "../../core/supabase.ts";
import { getStripe } from "../../core/stripe.ts";
import { type PdfBlock, renderPdf } from "../../core/pdf.ts";
import { calculateTax, type TaxCalculationInput, type TaxQuote } from "./checkout-tax.ts";
import { type FeeTaxRecordArgs, feeTaxRecord, feeTaxRequest } from "./fee-tax.ts";
import { isBearerAuthorised } from "../../core/bearer.ts";
import { serverEnv } from "../../core/env.ts";

/**
 * FeeTaxBackendService — the tax inside the platform's own fees (LEGAL_COMPLIANCE LG8, Decisions #626,
 * #649; finance-model.md §9). The fees are tax-inclusive (#626 (A)): the money doors that earn a fee
 * request its tax while `platform_fee_tax_enabled` is on (`finance.fn_request_fee_tax`), and
 * {@link sweep} — the `finance-fee-tax` job — asks Stripe Tax, through CK4's one calculation sent
 * tax-inclusive, for the tax inside each requested fee for its customer at their billing address, and
 * records it (`finance.record_fee_tax`), which moves it from `fee_revenue` to `tax_payable`. A fee's
 * customer with no billing country is `unlocated`; a Stripe failure backs off and retries. No payout,
 * balance or preview changes. {@link statement} and {@link statementPdf} give a wallet owner their
 * monthly fee statement. ⚖️ The switch stays off; the product tax code (`platform_fee_tax_code`) is
 * the owner's and an accountant's, seeded unset, and while it is unset nothing is claimed.
 *
 * Gated on `FINANCE_BACKEND_LIVE`: with no database every method is a 503.
 */

// #region The job
/** What one {@link sweepFeeTaxes} run asks of the database and Stripe; faked in tests. */
export interface FeeTaxDeps {
	claim(limit: number): Promise<FeeTaxClaims>;
	calculate(input: TaxCalculationInput): Promise<TaxQuote>;
	record(args: FeeTaxRecordArgs): Promise<{ state: string }>;
	unlocated(id: string): Promise<void>;
	fail(id: string, error: string): Promise<void>;
}

async function rpc(fn: string, args: Record<string, unknown>): Promise<unknown> {
	const res = await getServiceClient().schema("finance").rpc(fn, args);
	if (res.error) throw new Error(`finance.${fn}: ${res.error.message}`, { cause: res.error });
	return res.data;
}

/** The live answers {@link sweepFeeTaxes} uses: the service role's doors and Stripe Tax. */
export function liveFeeTaxDeps(): FeeTaxDeps {
	return {
		claim: async (limit) => FeeTaxClaimsSchema.parse(await rpc("claim_fee_taxes", { p_limit: limit })),
		calculate: (input) => calculateTax(getStripe(), input),
		record: async (args) => (await rpc("record_fee_tax", { ...args })) as { state: string },
		unlocated: async (id) => void await rpc("mark_fee_tax_unlocated", { p_id: id }),
		fail: async (id, error) => void await rpc("fail_fee_tax", { p_id: id, p_error: error }),
	};
}

/**
 * One run: claim the charges due, then for each one locate its customer, ask Stripe for the tax inside
 * the fee and record it. A charge whose customer has no billing country is marked unlocated; one whose
 * calculation or record throws is failed (backed off) and never stops the rest.
 */
export async function sweepFeeTaxes(limit: number, deps: FeeTaxDeps): Promise<FeeTaxSweep> {
	const tally: FeeTaxSweep = { claimed: 0, recorded: 0, notDue: 0, unlocated: 0, failed: 0 };
	const { tax_code: taxCode, claims } = await deps.claim(limit);
	if (!taxCode) return { ...tally, skipped: "tax_code_missing" };
	tally.claimed = claims.length;
	for (const claim of claims) {
		const request = feeTaxRequest(claim, taxCode);
		try {
			if (!request) {
				await deps.unlocated(claim.id);
				tally.unlocated += 1;
				continue;
			}
			const quote = await deps.calculate(request);
			const { state } = await deps.record(feeTaxRecord(claim, request, quote, taxCode));
			if (state === "recorded") tally.recorded += 1;
			else tally.notDue += 1;
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error);
			console.error("[finance:fee-tax]", claim.id, reason);
			tally.failed += 1;
			try {
				await deps.fail(claim.id, reason);
			} catch (failError) {
				console.error("[finance:fee-tax:fail]", claim.id, failError);
			}
		}
	}
	return tally;
}
// #endregion

// #region The statement PDF
function money(minor: number, currency: string): string {
	return formatMoney(minor, currency.toUpperCase(), DEFAULT_LOCALE);
}

function day(iso: string): string {
	const d = new Date(iso);
	return Number.isNaN(d.getTime())
		? "—"
		: d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

const STATE_NOTE: Readonly<Record<string, string>> = {
	requested: "tax being calculated",
	not_due: "no tax due",
	unlocated: "no billing country: not calculated",
};

/** A statement's month in words: `November 2026`. */
export function monthLabel(month: string): string {
	const d = new Date(`${month}-01T00:00:00Z`);
	return Number.isNaN(d.getTime())
		? month
		: d.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

/**
 * A fee statement as PDF blocks: Projective as the supplier (its details pending LG1 (b), so it is not
 * a VAT invoice), the month, each fee with the tax inside it and what the rest is, and the totals per
 * currency. Pure; exported for tests.
 */
export function feeStatementBlocks(s: FeeStatement): PdfBlock[] {
	const blocks: PdfBlock[] = [
		{ kind: "row", left: { text: "Projective", size: 11, bold: true }, right: { text: "FEE STATEMENT", size: 11, bold: true } },
		{ kind: "row", left: { text: "Supplier details (legal name, VAT number) pending; this is not a VAT invoice.", size: 8 } },
		{ kind: "space", points: 10 },
		{ kind: "row", left: { text: monthLabel(s.month), size: 16, bold: true } },
		{ kind: "row", left: { text: "The platform's fees charged to you this month, each with the tax inside it.", size: 9 } },
		{ kind: "space", points: 10 },
		{
			kind: "row",
			left: { text: "Date · for · tax", size: 9, bold: true },
			right: { text: "Fee · of which tax", size: 9, bold: true },
		},
		{ kind: "rule" },
	];
	for (const r of s.rows) {
		const what = (r.what ?? (r.source === "escrow" ? "Stage fee" : "Product commission")).slice(0, 44);
		const label = r.kind === "reversal" ? `${what} (given back)` : what;
		const taxNote = r.state === "recorded"
			? `${r.jurisdiction ?? "Tax"}${r.reverseCharge ? " · reverse charge" : ""}`
			: (r.reverseCharge ? "Reverse charge: you account for the VAT" : STATE_NOTE[r.state] ?? r.state);
		blocks.push({
			kind: "row",
			left: { text: `${day(r.at)} · ${label} · ${taxNote}`.slice(0, 96), size: 9 },
			right: { text: `${money(r.feeMinor, r.currency)} · ${money(r.taxMinor, r.currency)}`, size: 9 },
		});
	}
	if (s.rows.length === 0) {
		blocks.push({ kind: "row", left: { text: "No platform fees this month.", size: 10 } });
	}
	blocks.push({ kind: "rule" });
	for (const t of s.totals) {
		blocks.push(
			{ kind: "row", left: { text: `Fees (${t.currency})`, size: 10 }, right: { text: money(t.feeMinor, t.currency), size: 10 } },
			{ kind: "row", left: { text: "of which tax", size: 10 }, right: { text: money(t.taxMinor, t.currency), size: 10 } },
			{ kind: "row", left: { text: "Fees net of tax", size: 10, bold: true }, right: { text: money(t.netMinor, t.currency), size: 10, bold: true } },
		);
	}
	blocks.push(
		{ kind: "space", points: 16 },
		{ kind: "row", left: { text: "Each fee is the figure it always was; where tax is due it sits inside the fee.", size: 8 } },
		{ kind: "row", left: { text: "Nothing was added to what you were charged.", size: 8 } },
	);
	return blocks;
}
// #endregion

export class FeeTaxBackendService {
	/** Whether a request carries the finance jobs' bearer (`FINANCE_CRON_SECRET`). */
	static isCronAuthorised(authorization: string | null): boolean {
		return isBearerAuthorised(authorization, serverEnv().financeCronSecret);
	}

	/** One run of the `finance-fee-tax` job (see {@link sweepFeeTaxes}). */
	static async sweep(limit = 20, deps: FeeTaxDeps = liveFeeTaxDeps()): Promise<ServiceResult<FeeTaxSweep>> {
		if (!isFinanceBackendLive()) {
			return fail(503, { message: "The fee tax job can't run in this environment." });
		}
		try {
			return ok(await sweepFeeTaxes(limit, deps));
		} catch (error) {
			console.error("[finance:fee-tax]", error instanceof Error ? error.message : error);
			return fail(503, { message: "The fee taxes couldn't be claimed just now." });
		}
	}

	/** Whether `platform_fee_tax_enabled` is on, read as the caller (any signed-in caller may). */
	static async enabled(actor: ReadActor): Promise<boolean> {
		if (!isFinanceBackendLive() || !actor.accessToken) return false;
		try {
			const { data } = await getUserClient(actor.accessToken).schema("security").from("platform_params")
				.select("value").eq("key", PLATFORM_FEE_TAX_PARAM).maybeSingle();
			return (data as { value?: unknown } | null)?.value === true;
		} catch {
			return false;
		}
	}

	/**
	 * One wallet owner's fee statement for a month (`YYYY-MM`), read under the caller's own session
	 * (`finance.get_fee_statement`: themself, a member who may see the team's finances, or an operator).
	 * 404 for anyone else, and while the switch is off with nothing recorded.
	 */
	static async statement(
		actor: ReadActor,
		owner: { type: "user" | "team"; id: string },
		month: string,
	): Promise<ServiceResult<FeeStatement>> {
		if (!isFinanceBackendLive()) return fail(503, { message: "Fee statements need the live database." });
		if (!actor.accessToken) return fail(401, { message: "Sign in to continue." });
		try {
			const res = await getUserClient(actor.accessToken).schema("finance").rpc("get_fee_statement", {
				p_owner_type: owner.type,
				p_owner_id: owner.id,
				p_month: `${month}-01`,
			});
			if (res.error) {
				if (res.error.code === "42501" || res.error.code === "28000") {
					return fail(404, { message: "That fee statement wasn't found.", details: { code: "not_found" } });
				}
				console.error("[finance:fee-statement]", res.error.message);
				return fail(503, { message: "The fee statement couldn't be read just now.", details: { code: "unavailable" } });
			}
			const parsed = FeeStatementRowSchema.safeParse(res.data);
			if (!parsed.success) return fail(502, { message: "The fee statement couldn't be read." });
			if (!parsed.data.enabled && parsed.data.rows.length === 0) {
				return fail(404, { message: "That fee statement wasn't found.", details: { code: "not_found" } });
			}
			return ok(parsed.data);
		} catch (error) {
			console.error("[finance:fee-statement]", error instanceof Error ? error.message : error);
			return fail(503, { message: "The fee statement couldn't be read just now.", details: { code: "unavailable" } });
		}
	}

	/** The statement as a PDF download. */
	static async statementPdf(
		actor: ReadActor,
		owner: { type: "user" | "team"; id: string },
		month: string,
	): Promise<ServiceResult<{ filename: string; bytes: Uint8Array<ArrayBuffer> }>> {
		const read = await FeeTaxBackendService.statement(actor, owner, month);
		if (!read.ok || !read.data) return read as ServiceResult<never>;
		return ok({
			filename: `projective-fee-statement-${month}.pdf`,
			bytes: renderPdf({ title: `Fee statement · ${monthLabel(month)}`, blocks: feeStatementBlocks(read.data) }),
		});
	}
}
