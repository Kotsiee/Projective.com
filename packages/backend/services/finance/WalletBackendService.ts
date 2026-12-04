import type {
	AccessView,
	ActivityRange,
	ActivityView,
	AddMethodInput,
	ConversionPreviewQuery,
	ConvertInput,
	DepositRuleInput,
	DistributeInput,
	FundEscrowInput,
	FundingView,
	IncomeSmootherEnrolInput,
	IncomeSourcesView,
	InvoicesView,
	MethodsView,
	MovePotInput,
	OwnConversionPreview,
	PayoutScheduleInput,
	PayoutsView,
	SavePotInput,
	SpendDecisionInput,
	SpendRequestInput,
	TopUpInput,
	TransactionListParams,
	TransactionPage,
	TransferInput,
	WalletActionRequest,
	WalletOverview,
	WalletFlowFilter,
	WalletQuery,
	WalletSwitcher,
	WithdrawInput,
} from "@projective/types/finance";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import type { ReadActor } from "../read-actor.ts";
import {
	accessOf,
	activityOf,
	fundingOf,
	invoicesOf,
	ledgerCsvOf,
	methodsOf,
	overviewOf,
	payoutsOf,
	switcherOf,
	transactionsOf,
} from "./live-wallet.ts";
import * as actions from "./wallet-actions.ts";
import { incomeSourcesOf } from "./wallet-income.ts";
import { type RenderedDocument, renderInvoicePdf, renderStatementPdf } from "./finance-documents.ts";
import type { RecurringRuleRequest, WalletActionOutcome } from "./wallet-actions.ts";
import { resolveWalletContext, type WalletContext } from "./wallet-scope.ts";
import type { ProposalAllowanceStatus } from "@projective/types/finance";
import {
	allowanceTeamFor,
	AllowanceAccessError,
	readProposalAllowance,
} from "./proposal-allowance.ts";
import { isFinanceBackendLive } from "../../core/supabase.ts";
import { canReadLive } from "../read-actor.ts";

/**
 * WalletBackendService — the FAT half of the context-scoped Wallet & Finance surface (`/wallet`, its
 * deep pages and its action modals): every read projection and every money action, each returning a
 * transport-agnostic {@link ServiceResult}.
 *
 * Everything reads and writes LIVE as the signed-in caller (`wallet-scope` · `live-wallet` ·
 * `wallet-actions`). ALL money math is server-side; the client only renders the `MoneyView`s returned.
 * A guest gets a 401, and an unexpected failure a 503 — never a sample wallet.
 */

type Result<T> = ServiceResult<T>;

const SIGNED_OUT = fail(401, { message: "Sign in to see your wallet." });
const UNREACHABLE = fail(503, { message: "We couldn't reach your wallet just now. Try again in a moment." });

/** Resolve the read, run it, and turn any unexpected failure into a 503 rather than a throw. */
async function read<T>(
	label: string,
	query: WalletQuery,
	actor: ReadActor,
	run: (ctx: WalletContext) => Promise<T> | T,
): Promise<Result<T>> {
	try {
		const ctx = await resolveWalletContext(query, actor);
		if (!ctx) return SIGNED_OUT as Result<T>;
		return ok(await run(ctx));
	} catch (error) {
		console.error(`[wallet:${label}]`, error instanceof Error ? error.message : error);
		return UNREACHABLE as Result<T>;
	}
}

/**
 * The query for a read about the whole account — its payouts, funding, methods, invoices and access —
 * which the movement dialogs act on in any currency, so a `?currency=` view never narrows it.
 */
function wholeAccount(query: WalletQuery): WalletQuery {
	return { ...query, currency: null };
}

/** Run a mutation; an unexpected failure is a 503, and nothing is reported as done. */
async function write(
	label: string,
	run: () => Promise<Result<{ result: WalletActionOutcome }>> | Result<{ result: WalletActionOutcome }>,
): Promise<Result<{ result: WalletActionOutcome }>> {
	try {
		return await run();
	} catch (error) {
		console.error(`[wallet:${label}]`, error instanceof Error ? error.message : error);
		return fail(503, {
			message: "We couldn't reach your wallet just now. Check its balance before trying again.",
		}) as Result<{ result: WalletActionOutcome }>;
	}
}

export class WalletBackendService {
	/** The wallet switcher (active wallet · selectable accounts · the read-only aggregate rollup). */
	static switcher(query: WalletQuery, actor: ReadActor): Promise<Result<{ switcher: WalletSwitcher }>> {
		return read("switcher", query, actor, (ctx) => ({ switcher: switcherOf(ctx) }));
	}

	/** The Overview hub projection for the query's wallet (or the aggregate). */
	static overview(query: WalletQuery, actor: ReadActor): Promise<Result<{ overview: WalletOverview }>> {
		return read("overview", query, actor, async (ctx) => ({ overview: await overviewOf(ctx) }));
	}

	/**
	 * The Overview AND the switcher from ONE resolution of the viewer's wallets — what the page, the lane
	 * and the header band need together, and what a currency or account switch refreshes together.
	 */
	static overviewWithSwitcher(
		query: WalletQuery,
		actor: ReadActor,
	): Promise<Result<{ overview: WalletOverview; switcher: WalletSwitcher }>> {
		return read("overview", query, actor, async (ctx) => ({
			overview: await overviewOf(ctx),
			switcher: switcherOf(ctx),
		}));
	}

	/** A filtered, sorted, paged page of the ledger for the Transactions table. */
	static transactions(
		query: WalletQuery,
		params: TransactionListParams,
		actor: ReadActor,
	): Promise<Result<{ page: TransactionPage }>> {
		return read("transactions", query, actor, async (ctx) => ({ page: await transactionsOf(ctx, params) }));
	}

	/** The Activity charts projection, its movements narrowed to one family of lines by `flows`. */
	static activity(
		query: WalletQuery,
		range: ActivityRange,
		actor: ReadActor,
		flows: WalletFlowFilter = "all",
	): Promise<Result<{ activity: ActivityView }>> {
		return read(
			"activity",
			query,
			actor,
			async (ctx) => ({ activity: await activityOf(ctx, range, flows) }),
		);
	}

	/**
	 * Where the last thirty days' earnings came from (Decision #680): staged projects, services, digital
	 * products and other earnings, each as `finance.ledger_income_sources` classes its lines, converted
	 * once into the viewer's currency. The window is the Activity `30d` window, in the viewer's zone.
	 */
	static incomeSources(
		query: WalletQuery,
		actor: ReadActor,
	): Promise<Result<{ income: IncomeSourcesView }>> {
		return read("income", query, actor, async (ctx) => ({ income: await incomeSourcesOf(ctx) }));
	}

	/** The Payouts projection. */
	static payouts(query: WalletQuery, actor: ReadActor): Promise<Result<{ payouts: PayoutsView }>> {
		return read(
			"payouts",
			wholeAccount(query),
			actor,
			async (ctx) => ({ payouts: await payoutsOf(ctx) }),
		);
	}

	/** The Funding projection. */
	static funding(query: WalletQuery, actor: ReadActor): Promise<Result<{ funding: FundingView }>> {
		return read(
			"funding",
			wholeAccount(query),
			actor,
			async (ctx) => ({ funding: await fundingOf(ctx) }),
		);
	}

	/** The Methods projection. */
	static methods(query: WalletQuery, actor: ReadActor): Promise<Result<{ methods: MethodsView }>> {
		return read(
			"methods",
			wholeAccount(query),
			actor,
			async (ctx) => ({ methods: await methodsOf(ctx) }),
		);
	}

	/** The Invoices projection (business). */
	static invoices(query: WalletQuery, actor: ReadActor): Promise<Result<{ invoices: InvoicesView }>> {
		return read("invoices", wholeAccount(query), actor, async (ctx) => ({ invoices: await invoicesOf(ctx) }));
	}

	/** The Access projection (team/business). */
	static access(query: WalletQuery, actor: ReadActor): Promise<Result<{ access: AccessView }>> {
		return read(
			"access",
			wholeAccount(query),
			actor,
			async (ctx) => ({ access: await accessOf(ctx) }),
		);
	}

	/**
	 * The wallet's ledger as CSV, with the Transactions page's filters applied (each amount in the
	 * currency it was stored in).
	 */
	static exportLedger(
		query: WalletQuery,
		params: TransactionListParams,
		actor: ReadActor,
	): Promise<Result<{ filename: string; csv: string }>> {
		return read("export", query, actor, (ctx) => ledgerCsvOf(ctx, params));
	}

	// #region Documents
	/**
	 * An invoice or a statement as a PDF, rendered on request from what the caller may read (RLS).
	 * Every refusal names its `details.code`: `signed_out` (401), `not_found` (404: it does not exist or
	 * is not theirs to see) or `unavailable` (503).
	 */
	static async documentPdf(
		kind: "invoice" | "statement",
		id: string,
		actor: ReadActor,
	): Promise<Result<RenderedDocument>> {
		if (!actor.userId || !actor.accessToken) {
			return fail(401, { message: SIGNED_OUT.message, details: { code: "signed_out" } });
		}
		try {
			const doc = kind === "invoice"
				? await renderInvoicePdf(actor.accessToken, id)
				: await renderStatementPdf(actor.accessToken, id);
			return doc
				? ok(doc)
				: fail(404, { message: `That ${kind} wasn't found.`, details: { code: "not_found" } });
		} catch (error) {
			console.error(`[wallet:${kind}-pdf]`, error instanceof Error ? error.message : error);
			return fail(503, { message: UNREACHABLE.message, details: { code: "unavailable" } });
		}
	}
	// #endregion

	// #region Mutations
	static topUp(input: TopUpInput, query: WalletQuery, actor: ReadActor) {
		return write("top-up", () => actions.topUp(input, query, actor));
	}

	static withdraw(input: WithdrawInput, query: WalletQuery, actor: ReadActor) {
		return write("withdraw", () => actions.withdraw(input, query, actor));
	}

	static transfer(input: TransferInput, query: WalletQuery, actor: ReadActor) {
		return write("transfer", () => actions.transfer(input, query, actor));
	}

	static distribute(input: DistributeInput, query: WalletQuery, actor: ReadActor) {
		return write("distribute", () => actions.distribute(input, query, actor));
	}

	static fundEscrow(input: FundEscrowInput, query: WalletQuery, actor: ReadActor) {
		return write("fund-escrow", () => actions.fundEscrow(input, query, actor));
	}

	static addRecurring(input: DepositRuleInput, query: WalletQuery, actor: ReadActor) {
		return write("recurring", () => actions.addRecurring(input, query, actor));
	}

	static addMethod(input: AddMethodInput, query: WalletQuery, actor: ReadActor) {
		return write("method", () => actions.addMethod(input, query, actor));
	}

	static setPayout(input: PayoutScheduleInput, query: WalletQuery, actor: ReadActor) {
		return write("payout", () => actions.setPayout(input, query, actor));
	}

	static requestSpend(input: SpendRequestInput, query: WalletQuery, actor: ReadActor) {
		return write("spend-request", () => actions.requestSpend(input, query, actor));
	}

	static decideSpend(input: SpendDecisionInput, query: WalletQuery, actor: ReadActor) {
		return write("spend-decision", () => actions.decideSpend(input, query, actor));
	}

	static enrolSmoother(input: IncomeSmootherEnrolInput, query: WalletQuery, actor: ReadActor) {
		return write("smoother", () => actions.enrolSmoother(input, query, actor));
	}

	static changeRecurring(input: RecurringRuleRequest, query: WalletQuery, actor: ReadActor) {
		return write("recurring-change", () => actions.changeRecurring(input, query, actor));
	}

	static savePot(input: SavePotInput, query: WalletQuery, actor: ReadActor) {
		return write("pot-save", () => actions.savePot(input, query, actor));
	}

	static movePot(input: MovePotInput, query: WalletQuery, actor: ReadActor) {
		return write("pot-move", () => actions.movePot(input, query, actor));
	}

	static convert(input: ConvertInput, query: WalletQuery, actor: ReadActor) {
		return write("convert", () => actions.convert(input, query, actor));
	}

	/** What converting would give now (`GET /api/wallet/conversion`, FBP DB18): a read, moving nothing. */
	static async previewConversion(
		input: ConversionPreviewQuery,
		query: WalletQuery,
		actor: ReadActor,
	): Promise<Result<{ preview: OwnConversionPreview }>> {
		try {
			return await actions.previewConversion(input, query, actor);
		} catch (error) {
			console.error("[wallet:convert-preview]", error instanceof Error ? error.message : error);
			return fail(503, {
				message: "We couldn't price that conversion just now. Try again in a moment.",
			});
		}
	}

	/** Perform one validated {@link WalletActionRequest} — the single dispatch behind `POST /api/wallet/action`. */
	static perform(
		input: WalletActionRequest,
		query: WalletQuery,
		actor: ReadActor,
	): Promise<Result<{ result: WalletActionOutcome }>> {
		switch (input.action) {
			case "top_up":
				return WalletBackendService.topUp(input, query, actor);
			case "withdraw":
				return WalletBackendService.withdraw(input, query, actor);
			case "transfer":
				return WalletBackendService.transfer(input, query, actor);
			case "distribute":
				return WalletBackendService.distribute(input, query, actor);
			case "fund_escrow":
				return WalletBackendService.fundEscrow(input, query, actor);
			case "new_recurring":
				return WalletBackendService.addRecurring(input, query, actor);
			case "add_method":
				return WalletBackendService.addMethod(input, query, actor);
			case "set_payout":
				return WalletBackendService.setPayout(input, query, actor);
			case "request_spend":
				return WalletBackendService.requestSpend(input, query, actor);
			case "spend_decision":
				return WalletBackendService.decideSpend(input, query, actor);
			case "enrol_smoother":
				return WalletBackendService.enrolSmoother(input, query, actor);
			case "pause_recurring":
			case "resume_recurring":
			case "edit_recurring":
			case "archive_recurring":
				return WalletBackendService.changeRecurring(input, query, actor);
			case "save_pot":
				return WalletBackendService.savePot(input, query, actor);
			case "move_pot":
				return WalletBackendService.movePot(input, query, actor);
			case "convert":
				return WalletBackendService.convert(input, query, actor);
		}
	}
	// #endregion

	// #region Proposal allowance
	/**
	 * The acting subject's proposal allowance — the weekly quota, the anti-burst buffer, when the next
	 * token drips back, and whether an application would be accepted now (`GET /api/user/allowance`).
	 * The subject is the team named by `teamId`, else the person when `personal` is set, else the
	 * acting team context, else the person; the read itself lives in `proposal-allowance.ts`, behind
	 * `finance.get_proposal_allowance`.
	 */
	static async getProposalAllowanceStatus(
		actor: ReadActor,
		subject: { teamId?: string | null; personal?: boolean } = {},
	): Promise<Result<ProposalAllowanceStatus>> {
		if (!actor.userId) return fail(401, { message: "Sign in to see your proposal allowance." });
		if (isFinanceBackendLive() && !canReadLive(actor)) {
			return fail(401, { message: "Your session expired. Sign in again to see your proposals." });
		}
		try {
			const teamId = subject.teamId ?? (subject.personal ? null : allowanceTeamFor(actor));
			return ok(await readProposalAllowance(actor, teamId));
		} catch (error) {
			if (error instanceof AllowanceAccessError) {
				return fail(403, { message: error.message, errors: { teamId: "not_permitted" } });
			}
			console.error("[wallet:allowance]", error instanceof Error ? error.message : error);
			return fail(503, { message: "We couldn't read your proposal allowance just now." });
		}
	}
	// #endregion
}
