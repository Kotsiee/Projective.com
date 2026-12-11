import { apiFetch } from "@web/utils/api-client.ts";
import { getWallet, postWallet } from "./api.ts";
import { buildWalletQuery, ledgerApiParams } from "./wallet-model.ts";
import { FEE_STATEMENT_PATH } from "./fee-statements.ts";
import type { WalletResult } from "../types/results.ts";
import type { WalletCardHandoff, WalletFlowFilter } from "@projective/types/finance";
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
	InvoicesView,
	MethodsView,
	MovePotInput,
	OwnConversionPreview,
	PayoutScheduleInput,
	PayoutsView,
	RecurringAmountInput,
	RecurringRuleInput,
	SavePotInput,
	SpendDecisionInput,
	SpendRequestInput,
	TopUpInput,
	TransactionListParams,
	TransactionPage,
	TransferInput,
	WalletActionResult,
	WalletOverview,
	WalletSwitcher,
	WithdrawInput,
} from "../types/wallet-types.ts";

/**
 * WalletService — the THIN client controller for the `/wallet` surface. A dumb object of named methods;
 * each builds a query string / JSON payload and forwards to `/api/wallet/*`, returning a soft
 * {@link WalletResult}. No money math, no fixtures — the fat {@link WalletBackendService} owns the reads
 * AND the mutations; the overview / deep-page / lane / modal islands call these for their refines and
 * money moves (mirrors `CatalogueService`). All action payloads carry the target wallet + the viewer's
 * display currency, so the fat service returns amounts pre-converted + formatted (the client only renders
 * them).
 */

/**
 * The shared client context every call threads: the active wallet, the display currency and the
 * browser's time zone (what "Today" and a cash-flow day mean on the server's side of the read).
 */
export interface WalletContext {
	wallet: string | null;
	display: string | null;
	timezone?: string | null;
	/** The currency wallet the page reads (`?currency=`, Decision #435); movements ignore it. */
	currency?: string | null;
}

/** A finished download (the CSV export, a statement or invoice PDF), or the reason there is none. */
export type WalletExport =
	| { ok: true; blob: Blob; filename: string }
	| { ok: false; message: string };

/** The paths a wallet document is served from: the finance PDF doors, same-origin. */
const DOCUMENT_PATH = /^\/api\/finance\/(?:statements|invoices)\/[0-9a-f-]{36}\/pdf$/i;

/**
 * Reads a download's answer: only the expected file type is a file; any other answer is the API's
 * JSON refusal (`{ code, message }`), whose message is returned so the refusal is shown in its own
 * words, never saved to disk.
 */
async function fileOf(
	res: Response,
	type: string,
	fallbackName: string,
	failure: string,
): Promise<WalletExport> {
	if (res.ok && (res.headers.get("content-type") ?? "").startsWith(type)) {
		const disposition = res.headers.get("content-disposition") ?? "";
		const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? fallbackName;
		return { ok: true, blob: await res.blob(), filename };
	}
	const body = await res.json().catch(() => null) as { message?: string } | null;
	return { ok: false, message: body?.message || failure };
}

function qs(ctx: WalletContext, extra?: Record<string, string>): string {
	const base = buildWalletQuery(ctx);
	const params = new URLSearchParams(base);
	if (ctx.timezone) params.set("tz", ctx.timezone);
	if (extra) { for (const [k, v] of Object.entries(extra)) if (v) params.set(k, v); }
	const s = params.toString();
	return s ? `?${s}` : "";
}

export const WalletService = {
	/** The Overview hub + the wallet switcher for the active wallet. */
	overview(
		ctx: WalletContext,
	): Promise<WalletResult<{ overview: WalletOverview; switcher: WalletSwitcher }>> {
		return getWallet(`/api/wallet/overview${qs(ctx)}`);
	},

	/** The wallet switcher only (the lane's account switcher refresh). */
	switcher(ctx: WalletContext): Promise<WalletResult<{ switcher: WalletSwitcher }>> {
		return getWallet(`/api/wallet/switcher${qs(ctx)}`);
	},

	/** A filtered, sorted, paged page of the ledger. */
	transactions(
		ctx: WalletContext,
		params: TransactionListParams,
	): Promise<WalletResult<{ page: TransactionPage }>> {
		return getWallet(`/api/wallet/transactions${qs(ctx, ledgerApiParams(params))}`);
	},

	/**
	 * The ledger as CSV, with the page's filters. Only a CSV answer is a file; any other answer is read as
	 * the wallet's JSON refusal and its message returned, so an error is shown, never downloaded.
	 */
	async exportLedger(ctx: WalletContext, params: TransactionListParams): Promise<WalletExport> {
		const query = { ...ledgerApiParams(params) };
		delete query.cursor;
		delete query.limit;
		try {
			const res = await apiFetch(`/api/wallet/export${qs(ctx, query)}`, {
				headers: { accept: "text/csv, application/json" },
			});
			return await fileOf(
				res,
				"text/csv",
				"projective-wallet.csv",
				"The ledger couldn't be exported just now.",
			);
		} catch {
			return { ok: false, message: "Network error — the export didn't download. Try again." };
		}
	},

	/**
	 * A statement, bill or receipt PDF the server linked (`pdfHref`, `receiptHref`), fetched rather
	 * than followed (Audit R10, R11): only a PDF answer is a file. A refusal — a 403, a 404, a document
	 * not ready — comes back as its sentence for an `InlineNotice`, where a followed link would open
	 * the raw JSON. Only the finance PDF doors are fetched.
	 */
	async document(href: string): Promise<WalletExport> {
		// A monthly platform fee statement is a finance PDF door too (LEGAL LG8).
		if (!DOCUMENT_PATH.test(href) && !FEE_STATEMENT_PATH.test(href)) {
			return { ok: false, message: "That document isn't available to download." };
		}
		try {
			const res = await apiFetch(href, {
				headers: { accept: "application/pdf, application/json" },
			});
			return await fileOf(
				res,
				"application/pdf",
				"projective-document.pdf",
				"That document couldn't be downloaded just now.",
			);
		} catch {
			return { ok: false, message: "Network error — the PDF didn't download. Try again." };
		}
	},

	/** The Activity charts projection over a range, its movements narrowed by `flows`. */
	activity(
		ctx: WalletContext,
		range: ActivityRange,
		flows: WalletFlowFilter = "all",
	): Promise<WalletResult<{ activity: ActivityView }>> {
		return getWallet(
			`/api/wallet/activity${qs(ctx, { range, source: flows === "all" ? "" : flows })}`,
		);
	},

	/** The Payouts projection. */
	payouts(ctx: WalletContext): Promise<WalletResult<{ payouts: PayoutsView }>> {
		return getWallet(`/api/wallet/payouts${qs(ctx)}`);
	},

	/** The Funding projection. */
	funding(ctx: WalletContext): Promise<WalletResult<{ funding: FundingView }>> {
		return getWallet(`/api/wallet/funding${qs(ctx)}`);
	},

	/** The Methods projection. */
	methods(ctx: WalletContext): Promise<WalletResult<{ methods: MethodsView }>> {
		return getWallet(`/api/wallet/methods${qs(ctx)}`);
	},

	/** The Invoices projection (business). */
	invoices(ctx: WalletContext): Promise<WalletResult<{ invoices: InvoicesView }>> {
		return getWallet(`/api/wallet/invoices${qs(ctx)}`);
	},

	/** The Access projection (team/business). */
	access(ctx: WalletContext): Promise<WalletResult<{ access: AccessView }>> {
		return getWallet(`/api/wallet/access${qs(ctx)}`);
	},

	// #region Actions (all POST /api/wallet/action, discriminated by `action`)
	/** Top up by card: answers with the PaymentIntent the Payment Element confirms (`result.payment`). */
	topUp(input: TopUpInput): Promise<WalletResult<{ result: WalletActionResult & WalletCardHandoff }>> {
		return postWallet("/api/wallet/action", { action: "top_up", ...input });
	},
	withdraw(input: WithdrawInput): Promise<WalletResult<{ result: WalletActionResult & WalletCardHandoff }>> {
		return postWallet("/api/wallet/action", { action: "withdraw", ...input });
	},
	transfer(input: TransferInput): Promise<WalletResult<{ result: WalletActionResult }>> {
		return postWallet("/api/wallet/action", { action: "transfer", ...input });
	},
	/** Convert part of a wallet into the account's own wallet in another currency (FBP DB18). */
	convert(input: ConvertInput): Promise<WalletResult<{ result: WalletActionResult }>> {
		return postWallet("/api/wallet/action", { action: "convert", ...input });
	},
	/** What converting would give now: the rate and its date, the margin and the amount received. */
	previewConversion(
		input: ConversionPreviewQuery,
	): Promise<WalletResult<{ preview: OwnConversionPreview }>> {
		const params = new URLSearchParams({
			scope: input.scope,
			id: input.id,
			currency: input.currency,
			toCurrency: input.toCurrency,
			amountMinor: String(input.amountMinor),
		});
		return getWallet(`/api/wallet/conversion?${params}`);
	},
	distribute(input: DistributeInput): Promise<WalletResult<{ result: WalletActionResult }>> {
		return postWallet("/api/wallet/action", { action: "distribute", ...input });
	},
	fundEscrow(input: FundEscrowInput): Promise<WalletResult<{ result: WalletActionResult }>> {
		return postWallet("/api/wallet/action", { action: "fund_escrow", ...input });
	},
	addRecurring(input: DepositRuleInput): Promise<WalletResult<{ result: WalletActionResult }>> {
		return postWallet("/api/wallet/action", { action: "new_recurring", ...input });
	},
	/** Save a card: answers with the SetupIntent the Payment Element confirms (`result.setup`). */
	addMethod(input: AddMethodInput): Promise<WalletResult<{ result: WalletActionResult & WalletCardHandoff }>> {
		return postWallet("/api/wallet/action", { action: "add_method", ...input });
	},
	setPayout(input: PayoutScheduleInput): Promise<WalletResult<{ result: WalletActionResult }>> {
		return postWallet("/api/wallet/action", { action: "set_payout", ...input });
	},
	requestSpend(input: SpendRequestInput): Promise<WalletResult<{ result: WalletActionResult }>> {
		return postWallet("/api/wallet/action", { action: "request_spend", ...input });
	},
	decideSpend(input: SpendDecisionInput): Promise<WalletResult<{ result: WalletActionResult }>> {
		return postWallet("/api/wallet/action", { action: "spend_decision", ...input });
	},
	/** Pause, resume or remove one recurring deposit (`finance.update_deposit_rule`). */
	changeRecurring(
		input: RecurringRuleInput & {
			action: "pause_recurring" | "resume_recurring" | "archive_recurring";
		},
	): Promise<WalletResult<{ result: WalletActionResult }>> {
		return postWallet("/api/wallet/action", input);
	},
	/** Change a recurring deposit's amount, in the rule's own currency. */
	changeRecurringAmount(
		input: RecurringAmountInput,
	): Promise<WalletResult<{ result: WalletActionResult }>> {
		return postWallet("/api/wallet/action", { action: "edit_recurring", ...input });
	},
	/** Create, change or archive a pot (`finance.save_wallet_pot`). */
	savePot(input: SavePotInput): Promise<WalletResult<{ result: WalletActionResult }>> {
		return postWallet("/api/wallet/action", { action: "save_pot", ...input });
	},
	/** Earmark money into a pot, or release it to Available (`finance.move_pot_funds`). */
	movePot(input: MovePotInput): Promise<WalletResult<{ result: WalletActionResult }>> {
		return postWallet("/api/wallet/action", { action: "move_pot", ...input });
	},
	// #endregion
};
