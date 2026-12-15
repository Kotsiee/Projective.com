import { isPaymentsLive } from "../../core/stripe.ts";
import type {
	AccessView,
	ActivityRange,
	ActivityView,
	AuditRow,
	BillRow,
	BudgetBurn,
	BusinessExtras,
	CategorySlice,
	FlowGrain,
	FlowPoint,
	FundableStage,
	FundingView,
	IncomeSmootherState,
	IncomingItem,
	InvoicesView,
	KindSlice,
	MethodsView,
	MoneyAggregate,
	MoneyView,
	PaymentMethodView,
	PayoutsView,
	PersonalExtras,
	ProjectAllocation,
	ProjectFlow,
	ReleaseItem,
	SpendApprovalView,
	SpendingCapView,
	SplitRuleView,
	SplitShare,
	StatementRow,
	TeamExtras,
	TransactionListParams,
	TransactionPage,
	TxnCategory,
	VaultCapability,
	VaultMember,
	WalletAction,
	WalletCurrency,
	WalletLockCode,
	WalletOverview,
	WalletPotView,
	WalletSwitcher,
	WalletVariant,
	WalletVerification,
	WalletFlowFilter,
} from "@projective/types/finance";
import {
	allocationSlices,
	currencyExponent,
	DEFAULT_LOCALE,
	flowFilterAdmits,
	formatMoney,
	incomeSmootherFeeMinor,
	paramMinor,
	PAYOUT_SETUP_HREF,
	PotAction,
	RecurringRuleAction,
	walletVariant,
} from "@projective/types/finance";
import { workspaceHref } from "@projective/types/workspace";
import type { MoneyProjector } from "./commerce-money.ts";
import { MONEY_LOCKED, moneyWritesLive } from "./money-gate.ts";
import { type PayoutRunPlan, planPayoutRun } from "./payout-schedules.ts";
import { getUserClient } from "../../core/supabase.ts";
import { fetchPublicMedia, mediaUrl } from "../files/public-media.ts";
import {
	clearingKindLabel,
	PENDING_ROW_COLUMNS,
	type PendingRow,
	type PendingRowRaw,
	stillClearing,
} from "./pending-window.ts";
import {
	addGrain,
	bucketSeries,
	dateLabel,
	type FlowBucketRow,
	kindTotals,
	type LedgerFilter,
	ledgerFilterOf,
	ledgerPage,
	type LedgerTotalRow,
	listLedger,
	localDay,
	type ProjectFlowRow,
	readFirstMovement,
	readFlowBuckets,
	readLedgerTotals,
	readProjectFlow,
	reasonMeta,
	stageFacts,
	type StageFacts,
	stageHref,
	toLedgerLines,
	truncateDay,
} from "./wallet-ledger.ts";
import {
	aggregateEarmarked,
	aggregateRef,
	availableOf,
	earmarkedOf,
	expandCapabilities,
	primaryCurrency,
	refOf,
	spendableCents,
	sumOf,
	type WalletAccount,
	type WalletContext,
} from "./wallet-scope.ts";
import { standingFor } from "./wallet-standing.ts";
import { readStageFundingQuote } from "./stage-funding.ts";

/**
 * live-wallet — every `/wallet` read projection, built from the finance tables as the signed-in viewer.
 *
 * **The four balances are a projection, never stored** (`documentation/database/finance/Tables.md`):
 *
 * - **Available** — `finance.wallets.balance_cents`, the materialised running balance, less what the
 *   wallet's active pots earmark (`finance.fn_available_cents`): the only money that can be spent or
 *   withdrawn. **Earmarked**, the pots' part, is drawn beside it, so the two add up to the balance.
 * - **Locked** — escrow on active stages: for a seller, the escrows held for their work (what they
 *   will receive, net of the fee already set); for a paying business, the capital it has committed.
 * - **Pending** — earned money (releases and product sales) inside the safety window, net of any
 *   chargeback recovery (`finance.pending_releases`, `pending-window.ts`). Not in `balance_cents`.
 * - **On hold** — escrow under dispute (`escrows.status = 'disputed'`), and earned money frozen in
 *   its window while a payment dispute is open (`pending_releases.state = 'on_hold'`, ruling M3).
 *
 * Every figure is a stored amount converted once through the read's money projector; nothing here
 * invents a balance, a series or a counterparty. What a wallet does not have — no escrow, no pot, no
 * payout history — reads as empty, not as a plausible sample.
 */

// #region Environment
/**
 * The actions that need the Stripe fiat rails (Decision #125/#126), with the sentence the surface shows
 * on them when the processor is NOT connected in this deployment (no well-formed Stripe key; with
 * `FINANCE_BACKEND_LIVE` off the money switch's {@link MONEY_LOCKED} is shown instead). Where
 * it is connected they run; where it is not, each is offered locked with its reason and refused
 * server-side regardless (`PaymentBackendService` answers 503).
 */
export const PROCESSOR_REASON: Readonly<Partial<Record<WalletAction, string>>> = {
	top_up: "Top-ups need a payment processor, which isn't connected in this environment.",
	withdraw: "Withdrawals need a payout processor, which isn't connected in this environment.",
	new_recurring: "Recurring deposits need a payment processor, which isn't connected in this environment.",
	add_method: "Payment methods are added through the payment processor, which isn't connected in this environment.",
};

/**
 * What each automation lock says (Decision #337, ruling M6): the reason a LockedDialog shows, and the
 * message of the refusal a locked control's action answers with.
 */
export const LOCK_REASON: Readonly<Record<WalletLockCode, string>> = {
	smoother_planned:
		"The Income Smoother is planned but doesn't run yet, so you can't enrol for now.",
	conversion_not_priced:
		"Converting between your wallets isn't available yet. Your money stays in the currency it's held in.",
};

const DAY = 86_400_000;
const LIVE_PROJECT_STATUSES = ["active", "on_hold"];
// #endregion

// #region Small helpers
function clip(value: string, max: number): string {
	return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

function money(ctx: WalletContext, minor: number, currency: string): MoneyView {
	return ctx.money.price(minor, currency);
}

function walletIds(account: WalletAccount): string[] {
	return account.rows.map((row) => row.id);
}

function clearingLabel(availableAt: number, now = Date.now()): string {
	const days = Math.ceil((availableAt - now) / DAY);
	if (days <= 0) return "Clearing now";
	if (days === 1) return "Clears tomorrow";
	return `Clears in ${days} days`;
}

function nameOf(u: { username: string; first_name: string | null; last_name: string | null }): string {
	return [u.first_name, u.last_name].filter(Boolean).join(" ").trim() || u.username;
}

interface PersonFace {
	name: string;
	handle: string;
	avatar: string | null;
}

/** Public faces of a set of people (names, handles, avatars through the public-media door). */
async function peopleFaces(ctx: WalletContext, userIds: readonly string[]): Promise<Map<string, PersonFace>> {
	const out = new Map<string, PersonFace>();
	const ids = [...new Set(userIds)];
	if (ids.length === 0) return out;
	const client = getUserClient(ctx.actor.accessToken);
	const { data, error } = await client.schema("org").from("users_public")
		.select("user_id, username, first_name, last_name, avatar_file_id")
		.in("user_id", ids);
	if (error) throw new Error(`org.users_public read failed: ${error.message}`);
	const people = (data ?? []) as {
		user_id: string;
		username: string;
		first_name: string | null;
		last_name: string | null;
		avatar_file_id: string | null;
	}[];
	const media = await fetchPublicMedia(client, people.map((u) => u.avatar_file_id));
	for (const u of people) {
		out.set(u.user_id, {
			name: nameOf(u),
			handle: u.username,
			avatar: u.avatar_file_id ? mediaUrl(media.get(u.avatar_file_id), "sm") : null,
		});
	}
	return out;
}
// #endregion

// #region Balances
interface EscrowRow {
	id: string;
	project_stage_id: string;
	/** The ticket this escrow holds for, when it is one ticket's hold (`finance.escrows.ticket_id`). */
	ticket_id: string | null;
	payer_business_id: string | null;
	/** An INDIVIDUAL client who paid (Decision #126); exactly one payer column is set. */
	payer_user_id: string | null;
	payee_type: string;
	payee_id: string;
	/** The price held for the payee. */
	amount_cents: number;
	/** Everything the hold took from the payer: the price, its deadline bonus and the service fee. */
	hold_total_cents: number;
	/** The share of the price released to the payee; `null` until a release. */
	released_cents: number | null;
	/** The commission Projective kept: what the release charged, less what a ruling gave back. 0 until then. */
	platform_fee_cents: number;
	currency: string;
	status: string;
	created_at: string;
}

/**
 * The escrows that bear on an account: held for its work, or funded from its money. A person's own
 * wallet sees both halves — escrows held for their work AND escrows they funded as an individual client
 * (`payer_user_id`, Decision #126) — or the capital that left their wallet into escrow would vanish from
 * its total (#125(e)).
 */
async function escrowsFor(ctx: WalletContext, account: WalletAccount): Promise<EscrowRow[]> {
	let q = getUserClient(ctx.actor.accessToken).schema("finance").from("escrows")
		.select(
			"id, project_stage_id, ticket_id, payer_business_id, payer_user_id, payee_type, payee_id, amount_cents, hold_total_cents, released_cents, platform_fee_cents, commission_returned_cents, currency, status, created_at",
		);
	switch (account.scope) {
		case "personal":
			q = q.or(
				`and(payee_type.eq.freelancer,payee_id.eq.${ctx.viewer.userId}),payer_user_id.eq.${ctx.viewer.userId}`,
			);
			break;
		case "team":
			q = q.eq("payee_type", "team").eq("payee_id", account.id);
			break;
		case "business":
			q = q.eq("payer_business_id", account.id);
			break;
		default:
			return [];
	}
	const { data, error } = await q;
	if (error) throw new Error(`finance.escrows read failed: ${error.message}`);
	return ((data ?? []) as (EscrowRow & { commission_returned_cents: number })[]).map((e) => ({
		...e,
		amount_cents: Number(e.amount_cents) || 0,
		hold_total_cents: Number(e.hold_total_cents) || 0,
		released_cents: e.released_cents === null ? null : Number(e.released_cents) || 0,
		platform_fee_cents: Math.max(
			0,
			(Number(e.platform_fee_cents) || 0) - (Number(e.commission_returned_cents) || 0),
		),
	}));
}

/** Escrow still working (`held`, the column default `funded`, and a prepaid later stage, `reserved`). */
function isLive(e: EscrowRow): boolean {
	return e.status === "held" || e.status === "reserved";
}

/**
 * What an escrow is worth to this account: everything a payer committed to it, or the price a payee's work is
 * held at. A payee's commission is worked out at release, so while it is held the price is before it.
 */
function escrowValue(account: WalletAccount, e: EscrowRow): number {
	const paid = account.scope === "business" ||
		(account.scope === "personal" && e.payer_user_id !== null &&
			!(e.payee_type === "freelancer" && e.payee_id === e.payer_user_id));
	return paid ? e.hold_total_cents : Math.max(0, e.amount_cents - e.platform_fee_cents);
}

/**
 * Earned money still inside its window, in the two states it can be in: `pending` (clearing) and
 * `on_hold` (frozen while a payment dispute is open, ruling M3), each normalised to what it still
 * holds. Kept apart: On hold is its own figure, never Pending and never dropped (FCA N22).
 */
export function pendingByState(
	rows: readonly (PendingRowRaw & { state: string })[],
): { pending: PendingRow[]; onHold: PendingRow[] } {
	return {
		pending: stillClearing(rows.filter((r) => r.state === "pending")),
		onHold: stillClearing(rows.filter((r) => r.state === "on_hold")),
	};
}

/** The account's earned money still inside its window ({@link pendingByState}). */
async function pendingFor(
	ctx: WalletContext,
	account: WalletAccount,
): Promise<{ pending: PendingRow[]; onHold: PendingRow[] }> {
	const ids = walletIds(account);
	if (ids.length === 0) return { pending: [], onHold: [] };
	const { data, error } = await getUserClient(ctx.actor.accessToken).schema("finance").from("pending_releases")
		.select(`${PENDING_ROW_COLUMNS}, state`)
		.in("wallet_id", ids)
		.in("state", ["pending", "on_hold"]);
	if (error) throw new Error(`finance.pending_releases read failed: ${error.message}`);
	return pendingByState((data ?? []) as (PendingRowRaw & { state: string })[]);
}

/** The `tkt-…` slug and title of each ticket an escrow holds for, read as the viewer. */
async function ticketFacts(
	ctx: WalletContext,
	ticketIds: readonly (string | null)[],
): Promise<Map<string, { slug: string; title: string }>> {
	const out = new Map<string, { slug: string; title: string }>();
	const ids = [...new Set(ticketIds.filter((id): id is string => !!id))];
	if (ids.length === 0) return out;
	const { data, error } = await getUserClient(ctx.actor.accessToken).schema("projects")
		.from("tickets").select("id, slug, title").in("id", ids);
	// A ticket the viewer cannot read falls back to its stage's row rather than failing the wallet.
	if (error) return out;
	for (const t of (data ?? []) as { id: string; slug: string | null; title: string }[]) {
		if (t.slug) out.set(t.id, { slug: t.slug, title: t.title });
	}
	return out;
}
// #endregion

// #region Verification
/** The finance-verification gate for this wallet, from the database's own KYC/KYB state. */
function verificationFor(ctx: WalletContext, account: WalletAccount, variant: WalletVariant): WalletVerification {
	if (variant === "business") {
		const kyb = account.owner.kybStatus ?? "unverified";
		const verified = kyb === "verified";
		return {
			subject: "business",
			kycStatus: kyb,
			tier: verified ? 3 : kyb === "pending" ? 2 : null,
			payoutReady: verified,
			canWithdraw: verified,
			canEarn: true,
			prompt: verified
				? null
				: kyb === "pending"
				? "Business verification (KYB) is in review — this vault opens once it clears"
				: "Verify your business (KYB) to operate this vault",
			href: verified || kyb === "pending" ? null : "/settings/verification",
		};
	}
	// A buyer needs no identity check to pay (tap-and-pay, finance-model §KYC/KYB Gating) — and so gets
	// no banner. Taking money OUT still needs a verified payout account (`finance.begin_payout` refuses
	// without one, PA403), so withdrawing is locked until there is one, pointing at where it is set up;
	// a buyer who never withdraws is never nagged about it.
	if (!ctx.viewer.isFreelancer) {
		const hasPayout = ctx.viewer.hasPayoutAccount;
		return {
			subject: "client",
			kycStatus: "verified",
			tier: 1,
			payoutReady: hasPayout,
			canWithdraw: hasPayout,
			canEarn: true,
			prompt: null,
			href: hasPayout ? null : "/settings/verification",
		};
	}
	const kyc = ctx.viewer.kycStatus ?? "unverified";
	const verified = kyc === "verified";
	return {
		subject: "freelancer",
		kycStatus: kyc,
		tier: ctx.viewer.kycTier === 1 || ctx.viewer.kycTier === 2 || ctx.viewer.kycTier === 3
			? ctx.viewer.kycTier
			: verified ? 2 : null,
		payoutReady: verified && ctx.viewer.payoutReady,
		canWithdraw: verified && ctx.viewer.payoutReady,
		canEarn: verified,
		prompt: !verified
			? kyc === "pending" ? "Identity verification is in review — you can earn once it clears" : "Verify your identity to start earning"
			: !ctx.viewer.payoutReady
			? "Add a payout method to get paid"
			: null,
		// Both steps — the Level-2 identity check and the payout account — live on one page.
		href: (verified && ctx.viewer.payoutReady) || kyc === "pending" ? null : "/settings/verification",
	};
}
// #endregion

// #region Failed bank payouts
/** A `finance.payouts` row's onward payout to the bank, as the failed-bank check reads it. */
export interface BankPayoutRow {
	bank_status: "paid" | "failed" | "canceled" | null;
}

/**
 * Whether this viewer may act on the account's payouts: the people `finance.record_bank_payout` tells
 * of a failure. A personal wallet's owner holds every capability; on a team, business or enterprise
 * vault it is a `withdraw` holder (`manage_members` expands to it, as `fn_has_vault_capability` reads
 * it). Mirrors the door only to decide what to show; the money path is not touched.
 */
function actsOnPayouts(account: WalletAccount): boolean {
	return account.capabilities.includes("withdraw");
}

/**
 * Whether a bank refused one of the account's payouts and no later bank payout has re-paid it (FDD
 * X20; Decision #337, ruling M9 ⚖️, as built in #202 (a)), for a viewer who may act on it. The rows
 * are the account's payouts across all its wallets: the payout details are the account's, whatever
 * currency the page is narrowed to.
 *
 * A row reads `failed` exactly while its money waits in the connected account's Stripe balance:
 * `finance.record_bank_payout` marks it `paid` when a later bank payout carries the money back (its
 * `payout_failure` balance transaction), and a failure never undoes a later payout that paid. A
 * cancelled bank payout is not one: Stripe pays it again without the details changing, so there is
 * nothing for the reader to fix.
 */
export function payoutBankFailed(account: WalletAccount, rows: readonly BankPayoutRow[]): boolean {
	return actsOnPayouts(account) && rows.some((r) => r.bank_status === "failed");
}

/**
 * Where the account's payout details are fixed, as `finance.record_bank_payout`'s notice links them: a
 * person's Settings → Verification & payouts, or a team's or business's console Settings at its
 * Verification section (the door's `/<kind>/<slug>/verification`, written at the address that segment
 * now lives at). `null` for an enterprise, which has no such page, and for a viewer who may not act.
 */
export function payoutDetailsHref(account: WalletAccount): string | null {
	if (!actsOnPayouts(account)) return null;
	if (account.scope === "personal") return `${PAYOUT_SETUP_HREF}#payouts`;
	const handle = account.owner.handle?.trim();
	if ((account.scope !== "team" && account.scope !== "business") || !handle) return null;
	return workspaceHref(account.scope, handle, "verification");
}

/**
 * The account's payouts the bank refused and nothing has re-paid, read as the viewer across every one
 * of its wallets (`finance.payouts` is visible to whoever can view the wallet); at most one row, since
 * the answer is whether any exists.
 */
async function bankFailuresOf(
	ctx: WalletContext,
	account: WalletAccount,
): Promise<BankPayoutRow[]> {
	if (!actsOnPayouts(account)) return [];
	const whole = ctx.accounts.find((a) => a.key === account.key) ?? account;
	const ids = walletIds(whole);
	if (ids.length === 0) return [];
	const payouts = getUserClient(ctx.actor.accessToken).schema("finance").from("payouts");
	const { data, error } = await payouts
		.select("bank_status")
		.in("wallet_id", ids)
		.eq("bank_status", "failed")
		.limit(1);
	if (error) throw new Error(`finance.payouts read failed: ${error.message}`);
	return (data ?? []) as BankPayoutRow[];
}
// #endregion

// #region Actions
/** What {@link actionsFor} decides for one viewer on one wallet. */
export interface OfferedActions {
	offered: WalletAction[];
	unavailable: { action: WalletAction; reason: string }[];
	locks: { code: WalletLockCode; reason: string }[];
	recurring: RecurringRuleAction[];
	pots: PotAction[];
}

/**
 * What this viewer may do on this wallet (capability → absence), then which of those cannot run here
 * (environment → locked, with the reason: the money switch first, `FINANCE_BACKEND_LIVE` off
 * locking every action with {@link MONEY_LOCKED}; then the processor, then each action's own
 * state). The two gates behave differently on purpose — see the
 * footer rig — and the verification lock is applied on the client from `verification`. Automation
 * whose engine does not run is offered LOCKED, never dropped (Decision #337, ruling M6), with its own
 * reason before either gate: the Income Smoother's enrolment is locked whatever the environment.
 * `processorLive` is whether the payment processor is connected (the deployment's Stripe key, or
 * the Dev Context Switcher's `walletProcessor` in development, {@link processorLiveOf}).
 */
export function actionsFor(
	variant: WalletVariant,
	account: WalletAccount,
	accounts: readonly WalletAccount[],
	smoother: IncomeSmootherState | null,
	fundable: readonly FundableStage[],
	vaultHolds: boolean,
	splitAgreed: boolean,
	conversionPriced = false,
	processorLive: boolean = isPaymentsLive(),
): OfferedActions {
	const caps = account.capabilities;
	const offered: WalletAction[] = [];
	const personal = variant === "personal";
	if (caps.includes("add_funds")) offered.push("top_up");
	if (caps.includes("withdraw")) offered.push("withdraw");
	// Money leaves a vault only for someone who may withdraw from it; a person's own wallet always.
	if (personal || caps.includes("withdraw")) offered.push("transfer");
	if (variant === "team" && caps.includes("distribute")) offered.push("distribute");
	// Escrow is paid by a client business's vault, or by an individual owner's own wallet (Decision #197) —
	// offered on a person's wallet only while one of their projects has a stage waiting.
	if (account.scope === "business" && caps.includes("spend")) offered.push("fund_escrow");
	if (personal && fundable.length > 0) offered.push("fund_escrow");
	if (caps.includes("add_funds")) offered.push("new_recurring");
	if (personal || caps.includes("manage_billing")) offered.push("add_method");
	if (caps.includes("withdraw")) offered.push("set_payout");
	if (smoother?.status === "eligible") offered.push("enrol_smoother");
	// `finance.convert_between_own_wallets` (FBP DB18): a personal wallet's owner, or a `distribute` holder
	// on a vault. Offered locked while conversion is not priced (`fx_checkout_enabled`, Decision #435 (a)).
	if (personal || caps.includes("distribute")) offered.push("convert");
	// No free-form "Request spend": a request binds to the one thing it approves (a basket at checkout,
	// a ticket or stage to fund — BUSINESSES_AUDIT §4.3), so it is filed from that surface, never here.

	const unavailable: { action: WalletAction; reason: string }[] = [];
	const moneyOff = !moneyWritesLive();
	for (const action of offered) {
		// Automation with no engine is locked for that reason first: no switch or key would run it.
		if (action === "enrol_smoother") {
			unavailable.push({ action, reason: LOCK_REASON.smoother_planned });
			continue;
		}
		// The money switch next (`money-gate.ts`): off, every action is drawn locked with its reason.
		if (moneyOff) {
			unavailable.push({ action, reason: MONEY_LOCKED });
			continue;
		}
		const processor = processorLive ? undefined : PROCESSOR_REASON[action];
		if (processor) {
			unavailable.push({ action, reason: processor });
			continue;
		}
		if (action === "fund_escrow" && fundable.length === 0) {
			unavailable.push({ action, reason: "No stage is waiting for funding." });
		}
		if (action === "convert") {
			if (!conversionPriced) {
				unavailable.push({ action, reason: LOCK_REASON.conversion_not_priced });
			} else if (!account.rows.some((r) => spendableCents(r) > 0)) {
				unavailable.push({ action, reason: "This wallet has nothing to convert." });
			}
		}
		if (action === "distribute") {
			if (!splitAgreed) unavailable.push({ action, reason: "Agree how this team splits its income first." });
			else if (!vaultHolds) unavailable.push({ action, reason: "The vault has nothing to distribute." });
		}
		if (action === "transfer") {
			const currencies = new Set(
				account.rows.filter((r) => spendableCents(r) > 0).map((r) => r.currency),
			);
			const reachable = accounts.some((other) =>
				other.key !== account.key && other.rows.some((r) => currencies.has(r.currency))
			);
			if (!reachable) {
				unavailable.push({
					action,
					reason: currencies.size === 0
						? "This wallet has nothing to transfer."
						: "You have no other wallet in the same currency to move money to.",
				});
			}
		}
	}

	// Payout schedules (DB4) and pots (DB5, UI3) run; the Income Smoother is the one engine still planned.
	const locked: WalletLockCode[] = [];
	if (smoother) locked.push("smoother_planned");
	const locks = locked.map((code) => ({ code, reason: LOCK_REASON[code] }));

	// `finance.update_deposit_rule` takes the owner of a personal wallet (who holds every capability
	// there) or an `add_funds` holder on a vault.
	const recurring = caps.includes("add_funds") ? [...RecurringRuleAction.options] : [];
	// `finance.fn_can_manage_pots`: a personal wallet's owner, or a `distribute` holder on a vault.
	const pots = personal || caps.includes("distribute") ? [...PotAction.options] : [];
	return { offered, unavailable, locks, recurring, pots };
}

/**
 * Whether the wallet read treats the payment processor as connected: the Dev Context Switcher's
 * `walletProcessor` when the request carries one (development only), else the deployment's key.
 */
export function processorLiveOf(query: Pick<WalletContext["query"], "dev">): boolean {
	const sim = query.dev?.processor ?? "auto";
	return sim === "auto" ? isPaymentsLive() : sim === "up";
}
// #endregion

// #region Platform params
/** The platform params the wallet read applies. */
export interface WalletParams {
	/** `pending_release_days`: how long earned money clears before it is Available (Decision #191). */
	pendingReleaseDays: number;
	/** `income_smoother_fee_bp`: the fee an Income Smoother enrolment would capture now. */
	smootherFeeBp: number;
	/** `income_smoother_min_months`: the months of earnings an enrolment needs. */
	smootherMinMonths: number;
}

/** Each param's fallback when it is unset: the one the database itself applies (`COALESCE(…, n)`). */
const PARAM_FALLBACK = {
	pending_release_days: 7,
	income_smoother_fee_bp: 50,
	income_smoother_min_months: 3,
} as const;

/**
 * The wallet's params from `security.platform_params` rows: a missing or malformed value reads the
 * database's own fallback, and a negative one reads as 0, as `GREATEST(…, 0)` does.
 */
export function walletParamsOf(rows: readonly { key: string; value: unknown }[]): WalletParams {
	const param = (key: keyof typeof PARAM_FALLBACK): number => {
		const raw = rows.find((r) => r.key === key)?.value;
		const n = typeof raw === "number" || (typeof raw === "string" && raw.trim() !== "")
			? Number(raw)
			: Number.NaN;
		return Number.isInteger(n) ? Math.max(0, n) : PARAM_FALLBACK[key];
	};
	return {
		pendingReleaseDays: param("pending_release_days"),
		smootherFeeBp: param("income_smoother_fee_bp"),
		smootherMinMonths: param("income_smoother_min_months"),
	};
}

/**
 * Whether converting between one's own wallets is priced for this request (FBP DB18): the database's
 * `fx_checkout_enabled`, unless the Dev Context Switcher's `fxCheckout` says otherwise, read as
 * `finance.fn_fx_checkout_enabled` reads it: `off` always wins, `on` counts only where the database
 * honours development overrides (`dev_overrides_honoured`, a local database). The doors decide again.
 */
export function conversionPricedOf(
	rows: readonly { key: string; value: unknown }[],
	override: "on" | "off" | undefined,
): boolean {
	const flag = (key: string) => {
		const raw = rows.find((r) => r.key === key)?.value;
		return raw === true || raw === "true";
	};
	if (override === "off") return false;
	if (override === "on" && flag("dev_overrides_honoured")) return true;
	return flag("fx_checkout_enabled");
}

async function conversionPriced(ctx: WalletContext): Promise<boolean> {
	const { data, error } = await getUserClient(ctx.actor.accessToken).schema("security")
		.from("platform_params")
		.select("key, value")
		.in("key", ["fx_checkout_enabled", "dev_overrides_honoured"]);
	if (error) throw new Error(`security.platform_params read failed: ${error.message}`);
	return conversionPricedOf(
		(data ?? []) as { key: string; value: unknown }[],
		ctx.actor.fxCheckoutOverride,
	);
}

/**
 * The wallet's platform params, read as the viewer ("Read platform params"), so a window or a fee the
 * wallet states is the one the server applies (FCA N20, N21).
 */
export async function walletParams(ctx: WalletContext): Promise<WalletParams> {
	const { data, error } = await getUserClient(ctx.actor.accessToken).schema("security")
		.from("platform_params")
		.select("key, value")
		.in("key", Object.keys(PARAM_FALLBACK));
	if (error) throw new Error(`security.platform_params read failed: ${error.message}`);
	return walletParamsOf((data ?? []) as { key: string; value: unknown }[]);
}
// #endregion

// #region Personal extras
/** A `finance.income_smoothing` row (one per person and currency, `uq_income_smoothing_user`). */
export interface SmootherRow {
	enrolled: boolean;
	target_monthly_cents: number | string | null;
	currency: string;
	fee_bp: number;
	eligibility_met: boolean;
}

/**
 * The smoother row a wallet shows (Audit A7): an enrolment in the wallet's own currency, else any
 * enrolment (an existing one is never hidden), else the own currency's row; `null` when none applies.
 */
export function smootherRowFor(
	rows: readonly SmootherRow[],
	own: string | null,
): SmootherRow | null {
	const same = (r: SmootherRow) => own !== null && r.currency.toUpperCase() === own.toUpperCase();
	const enrolled = rows.filter((r) => r.enrolled);
	return enrolled.find(same) ?? enrolled[0] ?? rows.find(same) ?? null;
}

/**
 * The Income Smoother card for one currency (Audit A7, FCA N20): the history gate counts earnings in
 * that currency only, as `finance.set_income_smoother` does, from the first one the whole ledger holds
 * (`totals` are all-time `finance.ledger_totals` rows); an enrolment keeps the fee it captured,
 * and anything else is offered at today's `income_smoother_fee_bp`. The smoothed figure is the target
 * less its floored fee, in minor units. The smoother is Planned and its enrolment locked; this only
 * reads.
 */
export function smootherState(
	projector: MoneyProjector,
	row: SmootherRow | null,
	currency: string,
	totals: readonly LedgerTotalRow[],
	params: WalletParams,
): IncomeSmootherState {
	const earnings = totals.filter((r) =>
		r.direction === "credit" && r.currency.toUpperCase() === currency.toUpperCase() &&
		reasonMeta(r.reason, "credit").category === "earning"
	);
	const first = earnings.reduce(
		(min, r) => Math.min(min, Date.parse(r.first_at)),
		Number.POSITIVE_INFINITY,
	);
	const monthsElapsed = Number.isFinite(first) ? Math.floor((Date.now() - first) / (30 * DAY)) : 0;
	const monthsRequired = params.smootherMinMonths;
	const status: IncomeSmootherState["status"] = row?.enrolled
		? "enrolled"
		: row?.eligibility_met || monthsElapsed >= monthsRequired
		? "eligible"
		: "ineligible";
	const weeksToGo = status === "ineligible"
		? Math.max(0, Math.ceil(((monthsRequired * 30 * DAY) - (Number.isFinite(first) ? Date.now() - first : 0)) / (7 * DAY)))
		: 0;
	const feeBp = row?.enrolled ? Number(row.fee_bp) : params.smootherFeeBp;
	const target = row?.enrolled && row.target_monthly_cents ? Number(row.target_monthly_cents) : null;
	return {
		status,
		feeBp,
		monthsRequired,
		monthsElapsed: Math.min(monthsElapsed, 999),
		weeksToGo,
		targetMonthly: target !== null ? projector.price(target, currency) : null,
		// The smoothed figure after the fee — derived from the stored target, not projected income.
		projected: target !== null
			? projector.price(target - incomeSmootherFeeMinor(target, feeBp), currency)
			: null,
	};
}

/**
 * A person's smoother card on this wallet: every row they hold is read (one per currency), one shown;
 * `totals` are the wallet's all-time `finance.ledger_totals` rows.
 */
async function smootherFor(
	ctx: WalletContext,
	account: WalletAccount,
	totals: readonly LedgerTotalRow[],
): Promise<IncomeSmootherState> {
	const [res, params] = await Promise.all([
		getUserClient(ctx.actor.accessToken).schema("finance").from("income_smoothing")
			.select("enrolled, target_monthly_cents, currency, fee_bp, eligibility_met")
			.eq("user_id", ctx.viewer.userId),
		walletParams(ctx),
	]);
	if (res.error) throw new Error(`finance.income_smoothing read failed: ${res.error.message}`);
	const own = primaryCurrency(account);
	const row = smootherRowFor((res.data ?? []) as SmootherRow[], own);
	return smootherState(ctx.money, row, row?.currency ?? own ?? ctx.money.display, totals, params);
}

/** Every active pot on the account's wallets, oldest first, each in its own currency. */
async function potsOf(ctx: WalletContext, account: WalletAccount): Promise<WalletPotView[]> {
	const ids = walletIds(account);
	if (ids.length === 0) return [];
	const { data, error } = await getUserClient(ctx.actor.accessToken).schema("finance")
		.from("wallet_pots")
		.select("id, purpose, name, balance_cents, currency, auto_allocate_bp, goal_cents")
		.in("wallet_id", ids)
		.eq("active", true)
		.order("created_at", { ascending: true })
		.order("id", { ascending: true })
		.limit(40);
	if (error) throw new Error(`finance.wallet_pots read failed: ${error.message}`);
	return ((data ?? []) as {
		id: string;
		purpose: WalletPotView["purpose"];
		name: string;
		balance_cents: number | string;
		currency: string;
		auto_allocate_bp: number;
		goal_cents: number | string | null;
	}[]).map((pot) => ({
		id: pot.id,
		purpose: pot.purpose,
		name: clip(pot.name, 120),
		balance: money(ctx, Number(pot.balance_cents) || 0, pot.currency),
		autoAllocateBp: Number(pot.auto_allocate_bp) || 0,
		goal: pot.goal_cents === null ? null : money(ctx, Number(pot.goal_cents), pot.currency),
	}));
}

/** The instant the current calendar month began, in UTC (ISO) — where a month-to-date figure starts. */
export function monthStartUTC(now: number = Date.now()): string {
	const start = new Date(now);
	start.setUTCDate(1);
	start.setUTCHours(0, 0, 0, 0);
	return start.toISOString();
}

/**
 * A client's spend this month (FCA N33): every spend or escrow debit since the first of the month
 * (UTC) — `monthTotals` are `finance.ledger_totals` rows read from {@link monthStartUTC} — summed in
 * the currency it was paid in and converted once: never converted line by line and then summed, which
 * rounds every term, and never with a currency no rate converts quietly left out.
 */
export function spentThisMonthOf(
	money: MoneyProjector,
	monthTotals: readonly LedgerTotalRow[],
): MoneyAggregate {
	return money.aggregate(
		monthTotals.filter((r) => {
			if (r.direction !== "debit") return false;
			const category = reasonMeta(r.reason, "debit").category;
			return category === "spend" || category === "escrow";
		}).map((r) => ({ minor: r.total_cents, currency: r.currency })),
	);
}

/**
 * A person's own-wallet extras: pots, a seller's smoother, a client's funding source and month spend.
 * `totals` are the wallet's all-time `finance.ledger_totals` rows.
 */
async function personalExtras(
	ctx: WalletContext,
	account: WalletAccount,
	totals: readonly LedgerTotalRow[],
	lockedNet: MoneyView,
): Promise<PersonalExtras> {
	const db = getUserClient(ctx.actor.accessToken);
	if (!ctx.viewer.isFreelancer) {
		const [methodsRes, pots, monthTotals] = await Promise.all([
			db.schema("finance").from("payment_methods")
				.select("brand, last4, label, is_default_funding, status, method_role")
				.eq("owner_id", ctx.viewer.userId)
				.in("owner_type", ["user", "freelancer"]),
			potsOf(ctx, account),
			readLedgerTotals(ctx, walletIds(account), { from: monthStartUTC() }),
		]);
		if (methodsRes.error) throw new Error(`finance.payment_methods read failed: ${methodsRes.error.message}`);
		const methods = (methodsRes.data ?? []) as {
			brand: string | null;
			last4: string | null;
			label: string | null;
			is_default_funding: boolean;
			status: string;
			method_role: string;
		}[];
		const source = methods.find((m) => m.is_default_funding && m.method_role !== "payout") ??
			methods.find((m) => m.method_role !== "payout");
		return {
			incomeSmoother: null,
			taxPot: pots.find((p) => p.purpose === "tax") ?? null,
			pots,
			projectedFromLocked: null,
			fundingSource: source
				? clip([source.brand ?? source.label ?? "Card", source.last4 ? `·· ${source.last4}` : null].filter(Boolean).join(" "), 120)
				: null,
			spentThisMonth: spentThisMonthOf(ctx.money, monthTotals),
			fundable: await fundableStages(ctx, account),
		};
	}

	const [incomeSmoother, pots] = await Promise.all([
		smootherFor(ctx, account, totals),
		potsOf(ctx, account),
	]);
	return {
		incomeSmoother,
		taxPot: pots.find((p) => p.purpose === "tax") ?? null,
		pots,
		projectedFromLocked: lockedNet,
		fundingSource: null,
		spentThisMonth: null,
		fundable: await fundableStages(ctx, account),
	};
}
// #endregion

// #region Team extras
interface SplitRuleRow {
	rule_type: "co_op" | "finders_fee" | "benevolent_dictator";
	vault_bp: number;
	finder_user_id: string | null;
	finder_bp: number | null;
}

function splitLabel(type: SplitRuleRow["rule_type"]): string {
	switch (type) {
		case "co_op":
			return "Co-op · agreed stakes";
		case "finders_fee":
			return "Finder's fee";
		case "benevolent_dictator":
			return "Benevolent dictator";
	}
}

async function teamExtras(
	ctx: WalletContext,
	account: WalletAccount,
	escrows: readonly EscrowRow[],
): Promise<TeamExtras> {
	const db = getUserClient(ctx.actor.accessToken);
	const [ruleRes, stakesRes, membersRes] = await Promise.all([
		db.schema("finance").from("split_rules")
			.select("rule_type, vault_bp, finder_user_id, finder_bp")
			.eq("team_id", account.id)
			.eq("active", true)
			.maybeSingle(),
		db.schema("finance").from("contribution_agreements")
			.select("member_user_id, percent_bp")
			.eq("team_id", account.id),
		db.schema("finance").from("vault_permissions")
			.select("member_user_id, capabilities")
			.in("wallet_id", walletIds(account).length > 0 ? walletIds(account) : ["00000000-0000-0000-0000-000000000000"]),
	]);
	if (ruleRes.error) throw new Error(`finance.split_rules read failed: ${ruleRes.error.message}`);
	if (stakesRes.error) throw new Error(`finance.contribution_agreements read failed: ${stakesRes.error.message}`);
	if (membersRes.error) throw new Error(`finance.vault_permissions read failed: ${membersRes.error.message}`);

	const stakes = (stakesRes.data ?? []) as { member_user_id: string; percent_bp: number }[];
	const perms = new Map<string, string[]>();
	for (const p of (membersRes.data ?? []) as { member_user_id: string; capabilities: string[] | null }[]) {
		perms.set(p.member_user_id, p.capabilities ?? []);
	}
	const faces = await peopleFaces(ctx, stakes.map((s) => s.member_user_id));
	const members = stakes
		.map((s) => {
			const face = faces.get(s.member_user_id);
			const caps = perms.get(s.member_user_id) ?? ["view"];
			return {
				userId: s.member_user_id,
				handle: face?.handle ?? null,
				name: clip(face?.name ?? "Member", 120),
				avatar: face?.avatar ?? null,
				stakeBp: Number(s.percent_bp) || 0,
				role: caps.includes("manage_billing")
					? "owner" as const
					: caps.includes("manage_members")
					? "admin" as const
					: caps.includes("spend")
					? "pm" as const
					: "member" as const,
			};
		})
		.sort((a, b) => b.stakeBp - a.stakeBp);

	const rule = ruleRes.data as SplitRuleRow | null;
	// The preview divides the team's most recent release the documented way (finance-model.md §5):
	// the platform fee that release actually charged off the gross, the vault's cut off the net, then
	// each member's agreed stake, with anything that does not divide kept in the vault.
	const last = escrows.filter((e) => e.status === "released")
		.sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
	let splitRule: SplitRuleView;
	if (!rule) {
		splitRule = {
			ruleType: "co_op",
			label: "No split agreed yet",
			vaultBp: 0,
			finderHandle: null,
			finderBp: null,
			previewGross: null,
			previewFee: null,
			previewVault: null,
			previewShares: [],
		};
	} else if (!last) {
		splitRule = {
			ruleType: rule.rule_type,
			label: splitLabel(rule.rule_type),
			vaultBp: Number(rule.vault_bp) || 0,
			finderHandle: rule.finder_user_id ? faces.get(rule.finder_user_id)?.handle ?? null : null,
			finderBp: rule.finder_bp,
			previewGross: null,
			previewFee: null,
			previewVault: null,
			previewShares: [],
		};
	} else {
		const gross = last.released_cents ?? last.amount_cents;
		const fee = last.platform_fee_cents;
		const net = gross - fee;
		const vaultCut = Math.floor((net * (Number(rule.vault_bp) || 0)) / 10000);
		const remainder = net - vaultCut;
		let paid = 0;
		const shares: SplitShare[] = [];
		for (const m of members) {
			const minor = Math.floor((remainder * m.stakeBp) / 10000);
			paid += minor;
			shares.push({ name: m.name, handle: m.handle, amount: money(ctx, minor, last.currency), shareBp: m.stakeBp });
		}
		splitRule = {
			ruleType: rule.rule_type,
			label: splitLabel(rule.rule_type),
			vaultBp: Number(rule.vault_bp) || 0,
			finderHandle: rule.finder_user_id ? faces.get(rule.finder_user_id)?.handle ?? null : null,
			finderBp: rule.finder_bp,
			previewGross: money(ctx, gross, last.currency),
			previewFee: money(ctx, fee, last.currency),
			previewVault: money(ctx, vaultCut + (remainder - paid), last.currency),
			previewShares: shares.slice(0, 24),
		};
	}
	return {
		splitRule,
		members: members.map((m) => ({ ...m, handle: m.handle ? clip(m.handle, 40) : null })),
		vaultBalance: availableOf(ctx.money, account),
	};
}
// #endregion

// #region Business extras
/** The stage statuses a stage can be funded in (Decision #197) — `projects.fund_stage`'s own list. */
const FUNDABLE_STAGE_STATUSES = ["open", "assigned", "in_progress"] as const;

/**
 * Stages this wallet may fund right now (Decision #197): a business vault funds its client projects, a
 * person's own wallet the projects they own with no client business. A stage qualifies while open,
 * assigned or in progress with tickets nobody has paid for — claimed or not — at the figure the
 * database quotes for it (`projects.get_stage_funding_quote`, which reads `fn_stage_funding_need`: each
 * ticket's intensity price plus the deadline bonus held beside it, FBP DB13), so the list never shows
 * a figure the hold does not take. A stage with an unpriced ticket is listed with its `unpricedCount`
 * so the dialog can say why it cannot be funded yet; the figure a payer commits is re-quoted by the
 * database at the press (`wallet-actions.fundEscrow`).
 */
export async function fundableStages(ctx: WalletContext, account: WalletAccount): Promise<FundableStage[]> {
	if (!account.capabilities.includes("spend")) return [];
	if (account.scope !== "business" && account.scope !== "personal") return [];
	const db = getUserClient(ctx.actor.accessToken).schema("projects");
	const projectsRes = account.scope === "business"
		? await db.from("projects").select("id, slug, title, currency").eq(
			"client_business_id",
			account.id,
		)
		: await db.from("projects").select("id, slug, title, currency")
			.eq("owner_user_id", ctx.viewer.userId)
			.is("client_business_id", null);
	if (projectsRes.error) throw new Error(`projects.projects read failed: ${projectsRes.error.message}`);
	const projects = (projectsRes.data ?? []) as { id: string; slug: string; title: string; currency: string | null }[];
	if (projects.length === 0) return [];
	const stagesRes = await db.from("project_stages")
		.select("id, name, project_id, unit_price_cents")
		.in("project_id", projects.map((p) => p.id))
		.is("archived_at", null)
		.in("status", [...FUNDABLE_STAGE_STATUSES]);
	if (stagesRes.error) throw new Error(`projects.project_stages read failed: ${stagesRes.error.message}`);
	const stages = (stagesRes.data ?? []) as { id: string; name: string; project_id: string; unit_price_cents: number | null }[];
	if (stages.length === 0) return [];
	const ticketsRes = await db.from("tickets")
		.select("current_stage_id, unit_price_cents")
		.in("current_stage_id", stages.map((s) => s.id))
		.in("payment_status", ["unpaid", "needs_funding"])
		.not("status", "in", "(completed,cancelled,reported_hidden)");
	if (ticketsRes.error) throw new Error(`projects.tickets read failed: ${ticketsRes.error.message}`);
	const tickets = (ticketsRes.data ?? []) as { current_stage_id: string; unit_price_cents: number | null }[];

	const candidates = stages
		.filter((stage) => tickets.some((t) => t.current_stage_id === stage.id))
		.slice(0, 40);
	const quotes = await Promise.all(
		candidates.map((stage) => readStageFundingQuote(ctx.actor.accessToken, stage.project_id, stage.id)),
	);
	const out: FundableStage[] = [];
	candidates.forEach((stage, i) => {
		const quote = quotes[i];
		if (!quote.ok || quote.value.ticketCount === 0) return;
		const project = projects.find((p) => p.id === stage.project_id)!;
		out.push({
			projectId: clip(project.slug, 64),
			projectRowId: project.id,
			projectTitle: clip(project.title, 160),
			stageId: stage.id,
			stageName: clip(stage.name, 120),
			amount: money(ctx, quote.value.amountMinor, quote.value.currency),
			ticketCount: quote.value.ticketCount,
			unpricedCount: quote.value.unpricedCount,
		});
	});
	return out;
}

async function spendingCaps(ctx: WalletContext, account: WalletAccount): Promise<SpendingCapView[]> {
	const ids = walletIds(account);
	if (ids.length === 0) return [];
	const { data, error } = await getUserClient(ctx.actor.accessToken).schema("finance").from("spending_limits")
		.select("id, wallet_id, member_user_id, cap_cents, spent_cents, period_interval, resets_at")
		.in("wallet_id", ids);
	if (error) throw new Error(`finance.spending_limits read failed: ${error.message}`);
	const rows = (data ?? []) as {
		id: string;
		wallet_id: string;
		member_user_id: string;
		cap_cents: number | null;
		spent_cents: number;
		period_interval: string;
		resets_at: string | null;
	}[];
	const faces = await peopleFaces(ctx, rows.map((r) => r.member_user_id));
	return rows.map((r) => {
		const currency = account.rows.find((w) => w.id === r.wallet_id)?.currency ?? ctx.money.display;
		// NULL is "no ceiling", not a cap of zero (#125(e)).
		const cap = r.cap_cents === null ? null : Number(r.cap_cents) || 0;
		const spent = Number(r.spent_cents) || 0;
		const face = faces.get(r.member_user_id);
		const interval = r.period_interval === "weekly" || r.period_interval === "per_transaction"
			? r.period_interval
			: "monthly";
		return {
			id: r.id,
			memberName: clip(face?.name ?? "Member", 120),
			memberHandle: face?.handle ?? null,
			avatar: face?.avatar ?? null,
			cap: cap === null ? null : money(ctx, cap, currency),
			spent: money(ctx, spent, currency),
			interval: interval as SpendingCapView["interval"],
			utilizationBp: cap !== null && cap > 0 ? Math.min(10000, Math.round((spent / cap) * 10000)) : 0,
			resetsLabel: r.resets_at
				? `Resets ${new Date(r.resets_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}`
				: null,
		};
	});
}

async function businessExtras(
	ctx: WalletContext,
	account: WalletAccount,
	escrows: readonly EscrowRow[],
): Promise<BusinessExtras> {
	const db = getUserClient(ctx.actor.accessToken);
	const [projectsRes, invoicesRes, caps, fundable] = await Promise.all([
		db.schema("projects").from("projects")
			.select("id, budget_amount_cents, currency, status")
			.eq("client_business_id", account.id)
			.in("status", LIVE_PROJECT_STATUSES),
		db.schema("finance").from("invoices")
			.select("total_cents, currency, status")
			.eq("issue_to_business_id", account.id)
			.in("status", ["issued", "overdue"]),
		spendingCaps(ctx, account),
		fundableStages(ctx, account),
	]);
	if (projectsRes.error) throw new Error(`projects.projects read failed: ${projectsRes.error.message}`);
	if (invoicesRes.error) throw new Error(`finance.invoices read failed: ${invoicesRes.error.message}`);

	// The burn-down is the business's live project budgets against the escrow it has committed to
	// them. There is no separate operating-budget figure in the schema, so none is shown.
	const live = (projectsRes.data ?? []) as { id: string; budget_amount_cents: number | null; currency: string | null }[];
	const liveIds = new Set(live.map((p) => p.id));
	// Each figure is summed in the currency it is held in and converted once, so a budget in two
	// currencies is an estimate that says so, and a currency no rate converts is named, not dropped.
	const budget = ctx.money.aggregate(
		live.map((p) => ({
			minor: Number(p.budget_amount_cents ?? 0) || 0,
			currency: p.currency ?? "USD",
		})),
	);
	const stages = await stageFacts(ctx, escrows.map((e) => e.project_stage_id));
	const committed = escrows
		.filter((e) =>
			e.status !== "refunded" && liveIds.has(stages.get(e.project_stage_id)?.projectId ?? "")
		)
		.map((e) => ({ at: Date.parse(e.created_at), minor: e.hold_total_cents, currency: e.currency }))
		.sort((a, b) => a.at - b.at);
	const spent = ctx.money.aggregate(committed);
	const now = Date.now();
	const points: BudgetBurn["points"] = [];
	for (let d = 30; d >= 0; d -= 3) {
		const at = now - d * DAY;
		points.push({
			label: new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }),
			plannedMinor: Math.max(0, budget.minor),
			actualMinor: Math.max(0, ctx.money.aggregate(committed.filter((c) => c.at <= at)).minor),
		});
	}
	const invoices = (invoicesRes.data ?? []) as { total_cents: number; currency: string }[];
	const due = sumOf(ctx.money, invoices.map((inv) => ({ minor: Number(inv.total_cents) || 0, currency: inv.currency })));

	return {
		burnDown: {
			label: "Live project budgets",
			budget,
			spent,
			remaining: ctx.money.combine([budget, spent], Math.max(0, budget.minor - spent.minor)),
			utilizationBp: budget.minor > 0
				? Math.min(10000, Math.max(0, Math.round((spent.minor / budget.minor) * 10000)))
				: 0,
			points,
		},
		caps,
		invoicesDue: invoices.length,
		invoicesDueAmount: invoices.length > 0 ? due : null,
		fundable,
	};
}
// #endregion

// #region Overview
/**
 * The account's wallets, one per currency, each stated exactly in its own currency (Decision #435) —
 * read from every row the account holds, whichever one the page is narrowed to.
 */
export function currenciesOf(
	ctx: Pick<WalletContext, "accounts" | "currency">,
	account: WalletAccount,
	locale: string = DEFAULT_LOCALE,
): WalletCurrency[] {
	const whole = ctx.accounts.find((a) => a.key === account.key) ?? account;
	return [...whole.rows]
		.sort((a, b) => a.currency.localeCompare(b.currency))
		.slice(0, 12)
		.map((row) => {
			const code = row.currency.toUpperCase();
			return {
				currency: code,
				available: {
					minor: spendableCents(row),
					currency: code,
					display: formatMoney(spendableCents(row), code, locale),
					origin: null,
				},
				selected: ctx.currency === code,
			};
		});
}

/** The window the Overview's small cash-flow series draws: Activity's own "90d" (13 ISO weeks). */
const OVERVIEW_FLOW_RANGE = "90d" as const;

/**
 * The Overview's in-vs-out series: the same calendar buckets, summed in the database, that Activity
 * draws for {@link OVERVIEW_FLOW_RANGE}.
 */
async function overviewFlow(ctx: WalletContext, ids: readonly string[]): Promise<FlowPoint[]> {
	const { grain, buckets } = ACTIVITY_WINDOW[OVERVIEW_FLOW_RANGE];
	const lastDay = truncateDay(localDay(Date.now(), ctx.timezone), grain);
	const firstDay = addGrain(lastDay, grain, -(buckets - 1));
	const rows = (await readFlowBuckets(ctx, ids, { from: zoneSafeFrom(firstDay), to: null, grain }))
		.filter((r) => r.bucket >= firstDay);
	return bucketSeries(ctx, rows, firstDay, lastDay, grain);
}

/**
 * What a seller has earned, or a buyer has spent (spend and escrow funding), from all-time
 * `finance.ledger_totals` rows: each currency summed in the database, converted once.
 */
export function lifetimeOf(
	money: MoneyProjector,
	totals: readonly LedgerTotalRow[],
	seller: boolean,
): MoneyAggregate {
	return sumOf(
		money,
		totals.filter((r) => {
			const category = reasonMeta(r.reason, r.direction).category;
			return seller
				? r.direction === "credit" && category === "earning"
				: r.direction === "debit" && (category === "spend" || category === "escrow");
		}).map((r) => ({ minor: r.total_cents, currency: r.currency })),
	);
}

/** The Overview hub for the target wallet, or the read-only rollup. */
export async function overviewOf(ctx: WalletContext): Promise<WalletOverview> {
	if (ctx.target === "aggregate") return aggregateOverview(ctx);
	const account = ctx.target;
	const variant = walletVariant(account.scope);
	const ids = walletIds(account);
	const [totals, recentRows, flow, allEscrows, { pending, onHold: frozen }, bankFailures] =
		await Promise.all([
			readLedgerTotals(ctx, ids),
			listLedger(ctx, ids, {}, 8),
			overviewFlow(ctx, ids),
			escrowsFor(ctx, account),
			pendingFor(ctx, account),
			bankFailuresOf(ctx, account),
		]);
	// A one-currency view (Decision #435) counts only the money held in that currency.
	const escrows = ctx.currency
		? allEscrows.filter((e) => e.currency.toUpperCase() === ctx.currency)
		: allEscrows;

	const liveEscrows = escrows.filter(isLive);
	const disputed = escrows.filter((e) => e.status === "disputed");
	// Every figure is summed in the currency it is HELD in and converted once (`sumOf`), exactly as the
	// Available balance is. Converting each amount and summing the conversions rounds every term, so a
	// vault that has earned $2,911.75 and spent nothing would show £2,292.73 earned beside £2,292.72
	// held — a penny that does not exist, on the one surface whose job is to be exact.
	const locked = sumOf(ctx.money, liveEscrows.map((e) => ({ minor: escrowValue(account, e), currency: e.currency })));
	const pendingView = sumOf(ctx.money, pending.map((p) => ({ minor: p.amount_cents, currency: p.currency })));
	const onHold = sumOf(ctx.money, [
		...disputed.map((e) => ({ minor: escrowValue(account, e), currency: e.currency })),
		...frozen.map((p) => ({ minor: p.amount_cents, currency: p.currency })),
	]);
	const available = availableOf(ctx.money, account);
	const earmarked = earmarkedOf(ctx.money, account);
	const seller = account.scope === "team" || (account.scope === "personal" && ctx.viewer.isFreelancer);

	const lifetime = lifetimeOf(ctx.money, totals, seller);

	const [stages, tickets] = await Promise.all([
		stageFacts(ctx, [...liveEscrows, ...escrows].map((e) => e.project_stage_id)),
		ticketFacts(ctx, escrows.map((e) => e.ticket_id)),
	]);
	const escrowById = new Map(escrows.map((e) => [e.id, e]));
	/** A held amount links to the ticket it holds for (`?tkv=` opens it anywhere), else to its stage. */
	const ticketLink = (e: EscrowRow | undefined) => {
		const t = e?.ticket_id ? tickets.get(e.ticket_id) : undefined;
		const facts = e ? stages.get(e.project_stage_id) : undefined;
		return t && facts
			? {
				label: `${facts.projectTitle} · ${t.title}`,
				href: `/projects/${facts.projectSlug}/board?tkv=${encodeURIComponent(t.slug)}`,
			}
			: null;
	};
	const incoming: IncomingItem[] = [];
	if (account.scope !== "business") {
		// One row per ticket hold; a stage-wide hold (no ticket) keeps its stage's row.
		const byKey = new Map<string, EscrowRow[]>();
		for (const e of liveEscrows) {
			const key = e.ticket_id && tickets.has(e.ticket_id) ? `t:${e.ticket_id}` : e.project_stage_id;
			byKey.set(key, [...(byKey.get(key) ?? []), e]);
		}
		for (const [key, group] of [...byKey].slice(0, 8)) {
			const stageId = group[0].project_stage_id;
			const facts = stages.get(stageId);
			const link = key.startsWith("t:") ? ticketLink(group[0]) : null;
			incoming.push({
				id: `escrow-${key.replace("t:", "ticket-")}`,
				kind: "escrow_funded",
				label: clip(
					link?.label ?? (facts ? `${facts.projectTitle} · ${facts.stageName}` : "Escrow funded"),
					160,
				),
				amount: sumOf(ctx.money, group.map((e) => ({ minor: escrowValue(account, e), currency: e.currency }))),
				state: "locked",
				clearingLabel: "On active stage",
				clearingAt: null,
				clearingFraction: 0,
				href: link ? clip(link.href, 200) : facts ? clip(stageHref(facts), 200) : null,
			});
		}
	}
	for (const p of pending.slice(0, 12 - incoming.length)) {
		const link = ticketLink(p.escrow_id ? escrowById.get(p.escrow_id) : undefined);
		const releasedAt = Date.parse(p.released_at);
		const availableAt = Date.parse(p.available_at);
		const span = Math.max(1, availableAt - releasedAt);
		incoming.push({
			id: `pending-${p.id}`,
			kind: "pending_release",
			label: clip(link ? `Release clearing · ${link.label}` : clearingKindLabel(p), 160),
			amount: money(ctx, p.amount_cents, p.currency),
			state: "pending",
			clearingLabel: clearingLabel(availableAt),
			clearingAt: new Date(availableAt).toISOString(),
			clearingFraction: Math.min(1, Math.max(0, (Date.now() - releasedAt) / span)),
			href: link ? clip(link.href, 200) : "/wallet/transactions",
		});
	}

	const personal = variant === "personal"
		? await personalExtras(ctx, account, totals, locked)
		: null;
	const [team, business] = await Promise.all([
		variant === "team" ? teamExtras(ctx, account, escrows) : Promise.resolve(null),
		variant === "business" && account.scope === "business"
			? businessExtras(ctx, account, escrows)
			: Promise.resolve(null),
	]);
	const verification = verificationFor(ctx, account, variant);
	const vaultHolds = account.rows.some((r) => spendableCents(r) > 0);
	const splitAgreed = (team?.members.length ?? 0) > 0 && team?.splitRule.label !== "No split agreed yet";
	const { offered, unavailable, locks, recurring, pots } = actionsFor(
		variant,
		account,
		ctx.accounts,
		personal?.incomeSmoother ?? null,
		business?.fundable ?? personal?.fundable ?? [],
		vaultHolds,
		splitAgreed,
		await conversionPriced(ctx),
		processorLiveOf(ctx.query),
	);
	const standing = seller
		? await standingFor(
			ctx,
			account.scope === "team" ? { type: "team", id: account.id } : { type: "freelancer", id: ctx.viewer.userId },
		)
		: null;

	// The capital is the five displayed states added up, so the meter's segments sum to it exactly, and
	// it carries their marks: an estimate when any is, excluding what any excludes.
	const capital = ctx.money.combine([available, earmarked, locked, pendingView, onHold]);
	return {
		ref: refOf(ctx.money, account),
		variant,
		currencies: currenciesOf(ctx, account, ctx.money.locale),
		balances: {
			currency: ctx.money.display,
			availableCents: available.minor,
			lockedCents: locked.minor,
			pendingCents: pendingView.minor,
			onHoldCents: onHold.minor,
			lifetimeCents: lifetime.minor,
		},
		available,
		earmarked,
		locked,
		pending: pendingView,
		onHold,
		lifetime,
		capital,
		allocation: allocationSlices({
			available,
			earmarked,
			pending: pendingView,
			locked,
			on_hold: onHold,
		}),
		lockedStageCount: new Set(liveEscrows.map((e) => e.project_stage_id)).size,
		heldCaseCount: disputed.length + new Set(frozen.map((p) => p.escrow_id ?? p.order_id)).size,
		incoming: incoming.slice(0, 12),
		flow,
		flowRange: OVERVIEW_FLOW_RANGE,
		recent: await toLedgerLines(ctx, recentRows),
		quickActions: offered.slice(0, 10),
		unavailable: unavailable.slice(0, 10),
		locks,
		recurringActions: recurring,
		potActions: pots,
		capabilities: account.capabilities,
		verification,
		payoutBankFailed: payoutBankFailed(account, bankFailures),
		payoutDetailsHref: payoutDetailsHref(account),
		standing,
		personal,
		team,
		business,
	};
}

/** The read-only rollup: every visible wallet, summed. It moves nothing and carries no rung. */
async function aggregateOverview(ctx: WalletContext): Promise<WalletOverview> {
	const ids = ctx.accounts.flatMap(walletIds);
	const [totals, recentRows, flow] = await Promise.all([
		readLedgerTotals(ctx, ids),
		listLedger(ctx, ids, {}, 8),
		overviewFlow(ctx, ids),
	]);
	const ref = aggregateRef(ctx.money, ctx.accounts);
	const earmarked = aggregateEarmarked(ctx.money, ctx.accounts);
	const lifetime = lifetimeOf(ctx.money, totals, true);
	const personal = ctx.accounts.find((a) => a.scope === "personal");
	return {
		ref,
		variant: "personal",
		currencies: [],
		balances: {
			currency: ctx.money.display,
			availableCents: ref.available.minor,
			lockedCents: 0,
			pendingCents: 0,
			onHoldCents: 0,
			lifetimeCents: lifetime.minor,
		},
		available: ref.available,
		earmarked,
		locked: ctx.money.aggregate([]),
		pending: ctx.money.aggregate([]),
		onHold: ctx.money.aggregate([]),
		lifetime,
		capital: ctx.money.combine([ref.available, earmarked]),
		allocation: [],
		lockedStageCount: 0,
		heldCaseCount: 0,
		incoming: [],
		flow,
		flowRange: OVERVIEW_FLOW_RANGE,
		recent: await toLedgerLines(ctx, recentRows),
		quickActions: [],
		unavailable: [],
		locks: [],
		recurringActions: [],
		potActions: [],
		capabilities: ["view"],
		verification: personal ? verificationFor(ctx, personal, "personal") : verificationFor(ctx, ctx.accounts[0], "personal"),
		// The rollup moves nothing: a failed bank payout is said on the wallet it was paid from.
		payoutBankFailed: false,
		payoutDetailsHref: null,
		standing: null,
		personal: null,
		team: null,
		business: null,
	};
}
// #endregion

// #region Switcher
export function switcherOf(ctx: WalletContext): WalletSwitcher {
	const accounts = ctx.accounts.map((a) => refOf(ctx.money, a));
	const aggregate = aggregateRef(ctx.money, ctx.accounts);
	const active = ctx.target === "aggregate" ? aggregate : refOf(ctx.money, ctx.target);
	return { active, accounts, aggregate, requested: ctx.requested, resolved: ctx.resolved };
}
// #endregion

// #region Transactions + activity
export function transactionsOf(ctx: WalletContext, params: TransactionListParams): Promise<TransactionPage> {
	return ledgerPage(ctx, walletsInView(ctx), params);
}

/** Every wallet row the read covers: the target's, or every account's for the rollup. */
function walletsInView(ctx: WalletContext): string[] {
	return ctx.target === "aggregate" ? ctx.accounts.flatMap(walletIds) : walletIds(ctx.target);
}

/** A text cell as a spreadsheet will read it: quoted when it must be, and never a formula. */
export function csvText(value: string | null): string {
	let text = value ?? "";
	// A cell a spreadsheet would evaluate — `=`, `+`, `-`, `@`, or a control character first — is made
	// literal, so a counterparty named `=HYPERLINK(…)` stays a name when the export is opened.
	if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
	return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** How many lines one export page reads through the keyset door. */
const EXPORT_PAGE = 200;

/**
 * The wallet's ledger as CSV — every line the Transactions page's filters admit (direction, line
 * family, category, fund state, project, date range, search), newest first, read page by page through
 * the same keyset door to the last line: an export is the whole record, never its newest thousand lines
 * (audit D-03). Each amount is in the currency it was STORED in — an export is a record, and a record
 * in a converted currency would change every time the rates did. Debits are negative.
 */
export async function ledgerCsvOf(
	ctx: WalletContext,
	params: TransactionListParams = {},
): Promise<{ filename: string; csv: string }> {
	const ids = walletsInView(ctx);
	const filter: LedgerFilter = { ...ledgerFilterOf(ctx, params), after: null };
	const out = ["Date,Description,Counterparty,Category,Status,Amount,Currency,Card,Reference"];
	let more = ids.length > 0;
	while (more) {
		const rows = await listLedger(ctx, ids, filter, EXPORT_PAGE);
		for (const line of await toLedgerLines(ctx, rows)) {
			const held = line.amount.origin ?? line.amount;
			const exponent = currencyExponent(held.currency);
			const signed = (line.direction === "debit" ? -held.minor : held.minor) / 10 ** exponent;
			const card = line.instrument
				? `${line.instrument.brand}${line.instrument.last4 ? ` ${line.instrument.last4}` : ""}`
				: null;
			out.push([
				line.at,
				csvText(line.title),
				csvText(line.counterparty),
				line.kind,
				line.settlement,
				signed.toFixed(exponent),
				held.currency.toUpperCase(),
				csvText(card),
				csvText(line.subject?.label ?? line.refId),
			].join(","));
		}
		const last = rows[rows.length - 1];
		more = rows.length === EXPORT_PAGE;
		if (more) filter.after = { at: last.created_at, id: last.id };
	}
	const who = ctx.target === "aggregate" ? "all-accounts" : ctx.target.scope;
	const day = localDay(Date.now(), ctx.timezone);
	return { filename: `projective-wallet-${who}-${day}.csv`, csv: `${out.join("\r\n")}\r\n` };
}

/**
 * Each bounded window as calendar buckets: how many, of what grain. The window always ends with the
 * bucket holding today, so "the last 7 days" is today and the six days before it, and "the last 12
 * months" is this month and the eleven before it.
 */
const ACTIVITY_WINDOW: Readonly<
	Record<Exclude<ActivityRange, "all">, { grain: FlowGrain; buckets: number }>
> = {
	"7d": { grain: "day", buckets: 7 },
	"30d": { grain: "day", buckets: 30 },
	"90d": { grain: "week", buckets: 13 },
	"180d": { grain: "week", buckets: 26 },
	"12m": { grain: "month", buckets: 12 },
	"5y": { grain: "month", buckets: 60 },
};

/** The most buckets a series draws (the Zod cap); a longer "all" window keeps its newest buckets. */
const MAX_BUCKETS = 64;

/**
 * Where a bucketed read starts for a window whose first bucket is `firstDay`: the database truncates
 * in the viewer's zone, so asking from a day before that day's UTC midnight covers every UTC offset,
 * and the rows before the first bucket are dropped by the caller.
 */
function zoneSafeFrom(firstDay: string): string {
	return new Date(Date.parse(`${firstDay}T00:00:00Z`) - DAY).toISOString();
}

/**
 * The `all` window, sized to the ledger it covers: from the oldest movement to today, by day up to a
 * month, by week up to half a year, by month beyond. A wallet with no movements still draws a week, so
 * the chart has an axis to say "nothing yet" on.
 */
function allWindow(firstDay: string | null, today: string): { grain: FlowGrain; firstDay: string } {
	if (!firstDay) return { grain: "day", firstDay: addGrain(today, "day", -6) };
	const days =
		Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${firstDay}T00:00:00Z`)) / DAY) + 1;
	if (days <= 31) {
		return { grain: "day", firstDay: days < 7 ? addGrain(today, "day", -6) : firstDay };
	}
	if (days <= 182) return { grain: "week", firstDay: truncateDay(firstDay, "week") };
	const first = truncateDay(firstDay, "month");
	const floor = addGrain(truncateDay(today, "month"), "month", -(MAX_BUCKETS - 1));
	return { grain: "month", firstDay: first < floor ? floor : first };
}

/**
 * What each project moved in a window, from `finance.ledger_project_flow` rows (every escrow line the
 * viewer may attribute, summed in the database), narrowed to the lines `flows` admits; each project's
 * origin currencies summed, then converted once.
 */
export function movedByProject(
	money: MoneyProjector,
	rows: readonly ProjectFlowRow[],
	flows: WalletFlowFilter,
): Map<string, { title: string; href: string; value: MoneyAggregate }> {
	const held = new Map<string, { title: string; amounts: { minor: number; currency: string }[] }>();
	for (const r of rows) {
		if (!flowFilterAdmits(flows, r.reason)) continue;
		const entry = held.get(r.project_slug) ?? { title: r.project_title, amounts: [] };
		entry.amounts.push({ minor: r.total_cents, currency: r.currency });
		held.set(r.project_slug, entry);
	}
	return new Map(
		[...held].map(([slug, e]) => [slug, {
			title: e.title,
			href: `/projects/${slug}`,
			value: sumOf(money, e.amounts),
		}]),
	);
}

/** Sums database bucket rows per origin currency, then converts once. */
function sumRows(ctx: WalletContext, rows: readonly FlowBucketRow[]): MoneyAggregate {
	return sumOf(ctx.money, rows.map((r) => ({ minor: r.total_cents, currency: r.currency })));
}

/**
 * The Activity projection over a window. `flows` narrows what MOVED in it — the series, the totals,
 * the categories and what each project moved — to one family of lines (Decision #681); what stands now
 * (locked capital, projected income, releases, allocations) is read whole whatever it is.
 */
export async function activityOf(
	ctx: WalletContext,
	range: ActivityRange,
	flows: WalletFlowFilter = "all",
): Promise<ActivityView> {
	const now = Date.now();
	const ids = walletsInView(ctx);
	const today = localDay(now, ctx.timezone);
	let grain: FlowGrain;
	let firstDay: string;
	if (range === "all") {
		const first = await readFirstMovement(ctx, ids);
		({ grain, firstDay } = allWindow(
			first ? localDay(Date.parse(first), ctx.timezone) : null,
			today,
		));
	} else {
		const window = ACTIVITY_WINDOW[range];
		grain = window.grain;
		firstDay = addGrain(truncateDay(today, grain), grain, -(window.buckets - 1));
	}
	const lastDay = truncateDay(today, grain);

	const [flowRows, projectRows] = await Promise.all([
		readFlowBuckets(ctx, ids, { from: zoneSafeFrom(firstDay), to: null, grain }),
		readProjectFlow(ctx, ids, firstDay),
	]);
	const bucketRows = flowRows.filter((r) =>
		r.bucket >= firstDay && flowFilterAdmits(flows, r.reason)
	);
	const credits = bucketRows.filter((r) => r.direction === "credit");
	const debits = bucketRows.filter((r) => r.direction === "debit");
	const totalIn = sumRows(ctx, credits);
	const totalOut = sumRows(ctx, debits);

	const byCategoryHeld = new Map<TxnCategory, FlowBucketRow[]>();
	for (const r of bucketRows) {
		const category = reasonMeta(r.reason, r.direction).category;
		byCategoryHeld.set(category, [...(byCategoryHeld.get(category) ?? []), r]);
	}
	const categoryMinor = [...byCategoryHeld.entries()].map(([category, rows]) => ({
		category,
		amount: sumRows(ctx, rows),
	}));
	const categorySum = categoryMinor.reduce((a, b) => a + b.amount.minor, 0) || 1;
	const byCategory: CategorySlice[] = categoryMinor
		.sort((a, b) => b.amount.minor - a.amount.minor)
		.slice(0, 12)
		.map(({ category, amount }) => ({
			category,
			amount,
			shareBp: Math.round((amount.minor / categorySum) * 10000),
		}));

	const kinds = kindTotals(ctx, bucketRows);
	const kindVolume = kinds.reduce((a, k) => a + k.inMinor + k.outMinor, 0) || 1;
	const byKind: KindSlice[] = kinds.slice(0, 12).map((k) => ({
		kind: k.kind,
		amountIn: ctx.money.derived(k.inMinor),
		amountOut: ctx.money.derived(k.outMinor),
		volume: ctx.money.derived(k.inMinor + k.outMinor),
		shareBp: Math.min(10000, Math.round(((k.inMinor + k.outMinor) / kindVolume) * 10000)),
		lines: k.lines,
	}));

	const moved = movedByProject(ctx.money, projectRows, flows);
	const byProject: ProjectFlow[] = [...moved.entries()]
		.sort((a, b) => b[1].value.minor - a[1].value.minor)
		.slice(0, 24)
		.map(([id, e]) => ({ id: clip(id, 64), name: clip(e.title, 120), amount: e.value }));

	let lockedCapital: MoneyAggregate | null = null;
	let projectedIncome: MoneyAggregate | null = null;
	let burnDown: BudgetBurn | null = null;
	let releases: ReleaseItem[] = [];
	let topProjects: ProjectAllocation[] = [];
	if (ctx.target !== "aggregate") {
		const account = ctx.target;
		// On-hold money is contested and dated by nothing, so no projection counts it: the overview's
		// On hold figure carries it.
		const [escrows, { pending }, params] = await Promise.all([
			escrowsFor(ctx, account),
			pendingFor(ctx, account),
			walletParams(ctx),
		]);
		const live = escrows.filter(isLive);
		const seller = account.scope === "team" || (account.scope === "personal" && ctx.viewer.isFreelancer);
		// The same figure the Overview's meter shows, summed the same way (held currency, converted once).
		lockedCapital = sumOf(
			ctx.money,
			live.map((e) => ({ minor: escrowValue(account, e), currency: e.currency })),
		);
		if (seller) {
			// What a seller has coming and cannot spend yet: escrow on active stages, before the commission its
			// release takes, plus releases still inside their safety window.
			projectedIncome = sumOf(ctx.money, [
				...live.map((e) => ({ minor: escrowValue(account, e), currency: e.currency })),
				...pending.map((p) => ({ minor: p.amount_cents, currency: p.currency })),
			]);
		}
		if (account.scope === "business") burnDown = (await businessExtras(ctx, account, escrows)).burnDown;

		const escrowById = new Map(escrows.map((e) => [e.id, e]));
		const stages = await stageFacts(ctx, [
			...live.map((e) => e.project_stage_id),
			...pending.flatMap((p) => {
				const e = p.escrow_id ? escrowById.get(p.escrow_id) : undefined;
				return e ? [e.project_stage_id] : [];
			}),
		]);
		releases = releaseSchedule(
			ctx,
			account,
			live,
			pending,
			escrowById,
			stages,
			params.pendingReleaseDays,
		);
		topProjects = projectAllocation(ctx, account, live, pending, escrowById, stages, moved);
	}

	return {
		range,
		grain,
		timezone: ctx.timezone,
		flow: bucketSeries(ctx, bucketRows, firstDay, lastDay, grain),
		byCategory,
		byKind,
		byProject,
		topProjects,
		releases,
		totalIn,
		totalOut,
		net: ctx.money.combine([totalIn, totalOut], totalIn.minor - totalOut.minor),
		lockedCapital,
		projectedIncome,
		burnDown,
	};
}

/**
 * The projected clearances, soonest first: releases clearing their window on a known date, then
 * escrow on stages with a due date (projected to clear `pendingDays` — `pending_release_days`, the
 * window the server applies — after it), then escrow awaiting approval with nothing to date it.
 * Escrow is grouped per stage, as the overview groups it.
 */
function releaseSchedule(
	ctx: WalletContext,
	account: WalletAccount,
	live: readonly EscrowRow[],
	pending: readonly PendingRow[],
	escrowById: ReadonlyMap<string, EscrowRow>,
	stages: ReadonlyMap<string, StageFacts>,
	pendingDays: number,
): ReleaseItem[] {
	const items: ReleaseItem[] = [];
	for (const p of pending) {
		const escrow = p.escrow_id ? escrowById.get(p.escrow_id) : undefined;
		const stage = escrow ? stages.get(escrow.project_stage_id) : undefined;
		items.push({
			id: clip(`pending-${p.id}`, 64),
			label: clip(stage ? `${stage.projectTitle} · ${stage.stageName}` : clearingKindLabel(p), 160),
			href: stage ? clip(stageHref(stage), 200) : null,
			amount: money(ctx, p.amount_cents, p.currency),
			state: "pending",
			at: new Date(p.available_at).toISOString(),
			basis: "clearing",
		});
	}
	const byStage = new Map<string, EscrowRow[]>();
	for (const e of live) {
		byStage.set(e.project_stage_id, [...(byStage.get(e.project_stage_id) ?? []), e]);
	}
	for (const [stageId, group] of byStage) {
		const stage = stages.get(stageId);
		const due = stage?.dueAt ? Date.parse(stage.dueAt) : Number.NaN;
		items.push({
			id: clip(`escrow-${stageId}`, 64),
			label: clip(stage ? `${stage.projectTitle} · ${stage.stageName}` : "Escrow on a stage", 160),
			href: stage ? clip(stageHref(stage), 200) : null,
			amount: sumOf(
				ctx.money,
				group.map((e) => ({ minor: escrowValue(account, e), currency: e.currency })),
			),
			state: "locked",
			at: Number.isFinite(due) ? new Date(due + pendingDays * DAY).toISOString() : null,
			basis: Number.isFinite(due) ? "stage_due" : "awaiting_approval",
		});
	}
	return items
		.sort((a, b) => (a.at === null ? 1 : b.at === null ? -1 : a.at.localeCompare(b.at)))
		.slice(0, 24);
}

/**
 * Projects ranked by the capital this wallet has allocated to them — escrow held on their stages plus
 * releases still clearing — then by what they moved in the window, so a project that only moved money
 * still lists after the ones holding it.
 */
function projectAllocation(
	ctx: WalletContext,
	account: WalletAccount,
	live: readonly EscrowRow[],
	pending: readonly PendingRow[],
	escrowById: ReadonlyMap<string, EscrowRow>,
	stages: ReadonlyMap<string, StageFacts>,
	moved: ReadonlyMap<string, { title: string; href: string; value: MoneyView }>,
): ProjectAllocation[] {
	interface Acc {
		title: string;
		href: string;
		held: { minor: number; currency: string }[];
		clearing: { minor: number; currency: string }[];
	}
	const byProject = new Map<string, Acc>();
	const entry = (stage: StageFacts): Acc => {
		const found = byProject.get(stage.projectSlug);
		if (found) return found;
		const fresh: Acc = {
			title: stage.projectTitle,
			href: `/projects/${stage.projectSlug}`,
			held: [],
			clearing: [],
		};
		byProject.set(stage.projectSlug, fresh);
		return fresh;
	};
	for (const e of live) {
		const stage = stages.get(e.project_stage_id);
		if (stage) entry(stage).held.push({ minor: escrowValue(account, e), currency: e.currency });
	}
	for (const p of pending) {
		const escrow = p.escrow_id ? escrowById.get(p.escrow_id) : undefined;
		const stage = escrow ? stages.get(escrow.project_stage_id) : undefined;
		if (stage) entry(stage).clearing.push({ minor: p.amount_cents, currency: p.currency });
	}
	for (const [slug, m] of moved) {
		if (!byProject.has(slug)) {
			byProject.set(slug, { title: m.title, href: m.href, held: [], clearing: [] });
		}
	}
	const rows = [...byProject.entries()].map(([slug, acc]) => {
		const held = acc.held.length > 0 ? sumOf(ctx.money, acc.held) : ctx.money.derived(0);
		const clearing = acc.clearing.length > 0
			? sumOf(ctx.money, acc.clearing)
			: ctx.money.derived(0);
		return {
			slug,
			acc,
			held,
			clearing,
			allocated: ctx.money.derived(held.minor + clearing.minor),
			moved: moved.get(slug)?.value ?? ctx.money.derived(0),
		};
	});
	const allocatedSum = rows.reduce((a, r) => a + r.allocated.minor, 0);
	return rows
		.sort((a, b) => b.allocated.minor - a.allocated.minor || b.moved.minor - a.moved.minor)
		.slice(0, 12)
		.map((r) => ({
			id: clip(r.slug, 64),
			name: clip(r.acc.title, 120),
			href: clip(r.acc.href, 200),
			held: r.held,
			clearing: r.clearing,
			allocated: r.allocated,
			moved: r.moved,
			shareBp: allocatedSum > 0
				? Math.min(10000, Math.round((r.allocated.minor / allocatedSum) * 10000))
				: 0,
		}));
}
// #endregion

// #region Methods, funding, payouts
interface MethodRow {
	id: string;
	provider: string;
	brand: string | null;
	last4: string | null;
	label: string | null;
	method_role: "funding" | "payout" | "both";
	is_default_funding: boolean;
	is_default_payout: boolean;
	status: string;
}

async function methodsFor(ctx: WalletContext, account: WalletAccount): Promise<MethodRow[]> {
	const types = account.scope === "personal" ? ["user", "freelancer"] : [account.scope];
	const ownerId = account.scope === "personal" ? ctx.viewer.userId : account.id;
	const { data, error } = await getUserClient(ctx.actor.accessToken).schema("finance").from("payment_methods")
		.select("id, provider, brand, last4, label, method_role, is_default_funding, is_default_payout, status")
		.eq("owner_id", ownerId)
		.in("owner_type", types)
		.order("created_at", { ascending: true });
	if (error) throw new Error(`finance.payment_methods read failed: ${error.message}`);
	return (data ?? []) as MethodRow[];
}

function methodStatus(status: string): PaymentMethodView["status"] {
	return status === "expired" ? "expired" : status === "active" ? "active" : "inactive";
}

function methodLabel(m: MethodRow): string {
	return clip(m.label ?? [m.brand, m.last4 ? `·· ${m.last4}` : null].filter(Boolean).join(" ") ?? "Payment method", 120) ||
		"Payment method";
}

export async function methodsOf(ctx: WalletContext): Promise<MethodsView> {
	if (ctx.target === "aggregate") return { methods: [] };
	const rows = await methodsFor(ctx, ctx.target);
	return {
		methods: rows.map((m) => ({
			id: m.id,
			provider: clip(m.provider, 40),
			brand: m.brand ? clip(m.brand, 40) : null,
			last4: m.last4 ? m.last4.trim().slice(0, 4) : null,
			label: m.label ? clip(m.label, 120) : null,
			methodRole: m.method_role,
			isDefaultFunding: m.is_default_funding,
			isDefaultPayout: m.is_default_payout,
			status: methodStatus(m.status),
		})),
	};
}

export async function fundingOf(ctx: WalletContext): Promise<FundingView> {
	if (ctx.target === "aggregate") {
		return { sources: [], rules: [], balance: aggregateRef(ctx.money, ctx.accounts).available };
	}
	const account = ctx.target;
	const [methods, rulesRes] = await Promise.all([
		methodsFor(ctx, account),
		walletIds(account).length > 0
			? getUserClient(ctx.actor.accessToken).schema("finance").from("deposit_rules")
				.select("id, source_method_id, amount_cents, currency, interval, next_run_at, active, failure_count, last_error")
				.in("wallet_id", walletIds(account))
				// A removed rule is archived for good and never runs again; it is no longer the wallet's.
				.is("archived_at", null)
			: Promise.resolve({ data: [], error: null }),
	]);
	if (rulesRes.error) throw new Error(`finance.deposit_rules read failed: ${rulesRes.error.message}`);
	const sources = methods.filter((m) => m.method_role !== "payout").map((m) => ({
		id: m.id,
		label: methodLabel(m),
		brand: m.brand ? clip(m.brand, 40) : null,
		last4: m.last4 ? m.last4.trim().slice(0, 4) : null,
		role: m.method_role,
		isDefault: m.is_default_funding,
	}));
	const rules = ((rulesRes.data ?? []) as {
		id: string;
		source_method_id: string | null;
		amount_cents: number;
		currency: string;
		interval: "weekly" | "monthly" | "below_floor";
		next_run_at: string | null;
		active: boolean;
		failure_count: number;
		last_error: string | null;
	}[]).map((r) => {
		const source = methods.find((m) => m.id === r.source_method_id);
		return {
			id: r.id,
			amount: money(ctx, Number(r.amount_cents) || 0, r.currency),
			interval: r.interval,
			sourceLabel: source ? methodLabel(source) : null,
			// A floor top-up is parked at 'infinity' between crossings — it runs on the balance, not a date.
			nextRunLabel: r.interval === "below_floor"
				? "When the balance falls below the floor"
				: r.next_run_at
				? clip(dateLabel(r.next_run_at, Date.now(), ctx.timezone), 60)
				: "Not scheduled",
			active: r.active,
			failureNote: r.failure_count > 0 && r.last_error ? clip(`Last run failed — ${r.last_error}`, 200) : null,
		};
	});
	return { sources, rules, balance: availableOf(ctx.money, account) };
}

/**
 * When a payout schedule next pays, as the Upcoming row and the schedule editor say it, from the claim
 * maths ({@link planPayoutRun}). `null` for a manual schedule.
 */
export function payoutRunLabel(
	schedule: { mode: PayoutsView["schedule"]["mode"]; active: boolean },
	plan: PayoutRunPlan,
): string | null {
	if (schedule.mode === "manual") return null;
	switch (plan.kind) {
		case "off":
			return "Paused after three failed runs";
		case "pay":
			return "Paying out at the next run";
		case "skip":
			return "Due, but below the minimum payout";
		case "waiting":
			return plan.nextRunAt
				? clip(
					`Next run ${
						plan.nextRunAt.toLocaleDateString("en-GB", {
							weekday: "short",
							day: "numeric",
							month: "short",
							timeZone: "UTC",
						})
					}`,
					60,
				)
				: schedule.mode === "threshold"
				? "When your available balance reaches it"
				: null;
	}
}

export async function payoutsOf(ctx: WalletContext): Promise<PayoutsView> {
	if (ctx.target === "aggregate") {
		const personal = ctx.accounts.find((a) => a.scope === "personal") ?? ctx.accounts[0];
		return {
			schedule: { mode: "manual", destinationLabel: null, threshold: null, instant: false, nextRunLabel: null },
			destinations: [],
			incomeSmoother: null,
			instantAvailable: ctx.money.derived(0),
			instantFeeLabel: "Choose a wallet to see its payouts",
			history: [],
			verification: verificationFor(ctx, personal, "personal"),
		};
	}
	const account = ctx.target;
	const variant = walletVariant(account.scope);
	const db = getUserClient(ctx.actor.accessToken).schema("finance");
	const ownerTypes = account.scope === "personal" ? ["user", "freelancer"] : [account.scope];
	const ownerId = account.scope === "personal" ? ctx.viewer.userId : account.id;
	const scheduleCurrency = primaryCurrency(account) ?? ctx.money.display;
	const seller = variant === "personal" && ctx.viewer.isFreelancer;
	const [methods, scheduleRes, historyRes, incomeSmoother, minimumRes] = await Promise.all([
		methodsFor(ctx, account),
		// One schedule per owner per currency (`uq_payout_schedule_owner`): the wallet's own currency's.
		db.from("payout_schedules")
			.select("mode, destination_method_id, threshold_cents, currency, next_run_at, instant, active")
			.eq("owner_id", ownerId)
			.in("owner_type", ownerTypes)
			.eq("currency", scheduleCurrency)
			.limit(1)
			.maybeSingle(),
		walletIds(account).length > 0
			? db.from("payouts")
				.select("id, destination_method_id, amount_cents, currency, status, created_at, settled_at")
				.in("wallet_id", walletIds(account))
				.order("created_at", { ascending: false })
				.limit(24)
			: Promise.resolve({ data: [], error: null }),
		seller
			? readLedgerTotals(ctx, walletIds(account))
				.then((totals) => smootherFor(ctx, account, totals))
			: Promise.resolve(null),
		getUserClient(ctx.actor.accessToken).schema("security").from("platform_params")
			.select("value").eq("key", "min_withdrawal_minor").maybeSingle(),
	]);
	if (scheduleRes.error) {
		throw new Error(`finance.payout_schedules read failed: ${scheduleRes.error.message}`);
	}
	if (minimumRes.error) {
		throw new Error(`security.platform_params read failed: ${minimumRes.error.message}`);
	}
	if (historyRes.error) throw new Error(`finance.payouts read failed: ${historyRes.error.message}`);

	const destinations = methods.filter((m) => m.method_role !== "funding").map((m) => ({
		id: m.id,
		label: methodLabel(m),
		brand: m.brand ? clip(m.brand, 40) : null,
		last4: m.last4 ? m.last4.trim().slice(0, 4) : null,
		isDefault: m.is_default_payout,
	}));
	const schedule = scheduleRes.data as
		| {
			mode: PayoutsView["schedule"]["mode"];
			destination_method_id: string | null;
			threshold_cents: number | null;
			currency: string | null;
			next_run_at: string | null;
			instant: boolean;
			active: boolean;
		}
		| null;
	const destination = destinations.find((d) => d.id === schedule?.destination_method_id) ??
		destinations.find((d) => d.isDefault) ?? destinations[0];
	const walletCurrency = primaryCurrency(account) ?? ctx.money.display;
	const history = ((historyRes.data ?? []) as {
		id: string;
		destination_method_id: string | null;
		amount_cents: number;
		currency: string;
		status: "pending" | "paid" | "failed" | "cancelled" | "reversed";
		created_at: string;
	}[]).map((p) => ({
		id: p.id,
		amount: money(ctx, Number(p.amount_cents) || 0, p.currency),
		status: p.status,
		destinationLabel: clip(destinations.find((d) => d.id === p.destination_method_id)?.label ?? "Bank account", 120),
		at: new Date(p.created_at).toISOString(),
		dateLabel: dateLabel(p.created_at, Date.now(), ctx.timezone),
	}));

	return {
		schedule: {
			mode: schedule?.mode ?? "manual",
			destinationLabel: destination?.label ?? null,
			threshold: schedule?.threshold_cents ? money(ctx, Number(schedule.threshold_cents), schedule.currency ?? walletCurrency) : null,
			instant: schedule?.instant ?? false,
			nextRunLabel: schedule
				? payoutRunLabel(
					schedule,
					planPayoutRun(
						{
							mode: schedule.mode,
							active: schedule.active,
							nextRunAt: schedule.next_run_at ? new Date(schedule.next_run_at) : null,
							thresholdMinor: schedule.threshold_cents === null
								? null
								: Number(schedule.threshold_cents),
						},
						// What a run pays out of: Available, never less than nothing (`fn_payout_schedule_available`).
						Math.max(
							0,
							spendableCents(
								account.rows.find((r) =>
									r.currency.toUpperCase() === scheduleCurrency.toUpperCase()
								) ??
									{ balance_cents: 0, earmarked_cents: 0 },
							),
						),
						paramMinor((minimumRes.data as { value?: unknown } | null)?.value, scheduleCurrency) ??
							0,
						new Date(),
					),
				)
				: null,
		},
		destinations,
		incomeSmoother,
		instantAvailable: availableOf(ctx.money, account),
		// The Instant Payout fee magnitude is undecided platform-wide (finance-model §1.4) — never a figure.
		instantFeeLabel: "A small fee applies — shown before you confirm",
		history,
		verification: verificationFor(ctx, account, variant),
	};
}
// #endregion

// #region Invoices + access
/** A `finance.statements` row, as the Invoices page reads it. */
export interface StatementDbRow {
	id: string;
	period_start: string;
	currency: string;
	total_in_cents: number | string;
	total_out_cents: number | string;
	total_fees_cents: number | string;
	status: StatementRow["status"];
}

/** A month as the Invoices page names it ("September 2026"), on the UTC calendar statements run on. */
function monthLabel(at: string): string {
	return new Date(at).toLocaleDateString("en-GB", {
		month: "long",
		year: "numeric",
		timeZone: "UTC",
	});
}

/**
 * An issued statement as the Invoices page lists it (Audit R10): the document's own figures in its own
 * currency, and its PDF. `withCurrency` names the currency, for a vault with statements in several.
 */
export function statementRowOf(
	projector: MoneyProjector,
	s: StatementDbRow,
	withCurrency: boolean,
): StatementRow {
	const label = monthLabel(s.period_start);
	return {
		id: s.id,
		periodLabel: clip(withCurrency ? `${label} · ${s.currency.toUpperCase()}` : label, 60),
		totalIn: projector.aggregate([{ minor: Number(s.total_in_cents) || 0, currency: s.currency }]),
		totalOut: projector.aggregate([
			{ minor: Number(s.total_out_cents) || 0, currency: s.currency },
		]),
		totalFees: projector.aggregate([
			{ minor: Number(s.total_fees_cents) || 0, currency: s.currency },
		]),
		status: s.status,
		pdfHref: `/api/finance/statements/${s.id}/pdf`,
	};
}

/**
 * The month still accruing has no document yet, so it is drawn on the statement's own terms
 * (`fn_generate_statement`) from month-to-date `finance.ledger_totals` rows: money in, money out
 * without fees, and fees, each summed in the currency it is held in and converted once.
 */
export function accruingTotals(
	money: MoneyProjector,
	monthTotals: readonly LedgerTotalRow[],
): { totalIn: MoneyAggregate; totalOut: MoneyAggregate; totalFees: MoneyAggregate } {
	const inflow: { minor: number; currency: string }[] = [];
	const outflow: { minor: number; currency: string }[] = [];
	const fees: { minor: number; currency: string }[] = [];
	for (const r of monthTotals) {
		const held = { minor: r.total_cents, currency: r.currency };
		if (r.direction === "credit") inflow.push(held);
		else (reasonMeta(r.reason, "debit").category === "fee" ? fees : outflow).push(held);
	}
	return {
		totalIn: sumOf(money, inflow),
		totalOut: sumOf(money, outflow),
		totalFees: sumOf(money, fees),
	};
}

/** The Invoices projection (business): the accruing statement, issued statements, bills due, caps. */
export async function invoicesOf(ctx: WalletContext): Promise<InvoicesView> {
	if (ctx.target === "aggregate" || ctx.target.scope !== "business") {
		return { current: null, statements: [], bills: [], caps: [] };
	}
	const account = ctx.target;
	const db = getUserClient(ctx.actor.accessToken);
	const since = monthStartUTC();
	const [billsRes, statementsRes, monthTotals, caps] = await Promise.all([
		db.schema("finance").from("invoices")
			.select("id, project_stage_id, invoice_type, total_cents, currency, status, due_date, created_at")
			.eq("issue_to_business_id", account.id)
			.in("status", ["issued", "overdue"])
			.order("due_date", { ascending: true }),
		// Past statements are the documents the billing run issued on each 1st (`fn_generate_statement`).
		db.schema("finance").from("statements")
			.select(
				"id, period_start, currency, total_in_cents, total_out_cents, total_fees_cents, status",
			)
			.eq("owner_type", "business")
			.eq("owner_id", account.id)
			.lt("period_start", since)
			.order("period_start", { ascending: false })
			.order("currency", { ascending: true })
			.limit(12),
		readLedgerTotals(ctx, walletIds(account), { from: since }),
		spendingCaps(ctx, account),
	]);
	if (billsRes.error) throw new Error(`finance.invoices read failed: ${billsRes.error.message}`);
	if (statementsRes.error) {
		throw new Error(`finance.statements read failed: ${statementsRes.error.message}`);
	}
	const billRows = (billsRes.data ?? []) as {
		id: string;
		project_stage_id: string | null;
		invoice_type: string;
		total_cents: number;
		currency: string;
		status: string;
		due_date: string | null;
		created_at: string;
	}[];
	const stages = await stageFacts(ctx, billRows.map((b) => b.project_stage_id).filter((id): id is string => !!id));
	const now = Date.now();
	const bills: BillRow[] = billRows.map((b) => {
		const due = b.due_date ? Date.parse(b.due_date) : null;
		const overdue = b.status === "overdue" || (due !== null && due < now);
		const days = due === null ? null : Math.round((due - now) / DAY);
		const facts = b.project_stage_id ? stages.get(b.project_stage_id) : undefined;
		return {
			id: b.id,
			label: clip(facts ? `Stage invoice · ${facts.projectTitle}` : b.invoice_type === "consolidated_monthly" ? "Monthly statement" : "Invoice", 160),
			amount: money(ctx, Number(b.total_cents) || 0, b.currency),
			dueLabel: days === null
				? "No due date"
				: overdue
				? `Overdue ${Math.max(1, -days)} ${Math.abs(days) === 1 ? "day" : "days"}`
				: days === 0
				? "Due today"
				: `Due in ${days} ${days === 1 ? "day" : "days"}`,
			status: overdue ? "overdue" : "issued",
			overdue,
			pdfHref: `/api/finance/invoices/${b.id}/pdf`,
		} as BillRow;
	});

	const issued = (statementsRes.data ?? []) as StatementDbRow[];
	const several = new Set(issued.map((s) => s.currency.toUpperCase())).size > 1;
	return {
		current: {
			id: `statement-${account.id}-${since.slice(0, 7)}`,
			periodLabel: `${monthLabel(since)} · accruing`,
			...accruingTotals(ctx.money, monthTotals),
			status: "draft",
			pdfHref: null,
		},
		statements: issued.map((s) => statementRowOf(ctx.money, s, several)),
		bills,
		caps,
	};
}

/**
 * Whether `finance.decide_spend_approval` would take this viewer's decision (Audit V6): the request is
 * pending, someone else filed it, and the viewer holds `approve_spend` in the capability set the door
 * reads ({@link expandCapabilities}: `manage_members` implies it). The projection grants a member the
 * same capabilities on every wallet of an entity, so the account's set is the request wallet's.
 */
export function decidableBy(
	viewerId: string,
	capabilities: readonly VaultCapability[],
	approval: { requested_by: string; status: string },
): boolean {
	return approval.status === "pending" && approval.requested_by !== viewerId &&
		capabilities.includes("approve_spend");
}

export async function accessOf(ctx: WalletContext): Promise<AccessView> {
	if (ctx.target === "aggregate" || ctx.target.scope === "personal") {
		return { members: [], caps: [], approvals: [], audit: [], viewerCapabilities: ["view"] };
	}
	const account = ctx.target;
	const ids = walletIds(account);
	if (ids.length === 0) {
		return { members: [], caps: [], approvals: [], audit: [], viewerCapabilities: account.capabilities };
	}
	const db = getUserClient(ctx.actor.accessToken).schema("finance");
	const [permsRes, approvalsRes, auditRes, caps] = await Promise.all([
		db.from("vault_permissions").select("member_user_id, capabilities").in("wallet_id", ids),
		db.from("spend_approvals")
			.select("id, requested_by, amount_cents, currency, reason, status, created_at")
			.in("wallet_id", ids)
			.order("created_at", { ascending: false })
			.limit(40),
		db.from("ledger_audit")
			.select("id, actor_user_id, action, amount_cents, currency, metadata, created_at")
			.in("wallet_id", ids)
			.order("created_at", { ascending: false })
			.limit(60),
		spendingCaps(ctx, account),
	]);
	if (permsRes.error) throw new Error(`finance.vault_permissions read failed: ${permsRes.error.message}`);
	if (approvalsRes.error) throw new Error(`finance.spend_approvals read failed: ${approvalsRes.error.message}`);
	if (auditRes.error) throw new Error(`finance.ledger_audit read failed: ${auditRes.error.message}`);

	const perms = new Map<string, VaultCapability[]>();
	for (const p of (permsRes.data ?? []) as { member_user_id: string; capabilities: string[] | null }[]) {
		perms.set(p.member_user_id, expandCapabilities(p.capabilities ?? []));
	}
	const approvals = (approvalsRes.data ?? []) as {
		id: string;
		requested_by: string;
		amount_cents: number;
		currency: string;
		reason: string;
		status: SpendApprovalView["status"];
		created_at: string;
	}[];
	const audit = (auditRes.data ?? []) as {
		id: string;
		actor_user_id: string | null;
		action: AuditRow["action"];
		amount_cents: number;
		currency: string;
		metadata: Record<string, unknown> | null;
		created_at: string;
	}[];
	const faces = await peopleFaces(ctx, [
		...perms.keys(),
		...approvals.map((a) => a.requested_by),
		...audit.map((a) => a.actor_user_id).filter((id): id is string => !!id),
	]);

	const members: VaultMember[] = [...perms.entries()].map(([userId, caps]) => {
		const face = faces.get(userId);
		return {
			userId,
			handle: face?.handle ? clip(face.handle, 40) : null,
			name: clip(face?.name ?? "Member", 120),
			avatar: face?.avatar ?? null,
			role: caps.includes("manage_billing") ? "owner" : caps.includes("manage_members") ? "admin" : caps.includes("spend") ? "pm" : "member",
			capabilities: caps,
		};
	});
	const now = Date.now();
	return {
		members,
		caps,
		approvals: approvals.map((a) => {
			const face = faces.get(a.requested_by);
			return {
				id: a.id,
				requesterName: clip(face?.name ?? "Member", 120),
				requesterHandle: face?.handle ? clip(face.handle, 40) : null,
				amount: money(ctx, Number(a.amount_cents) || 0, a.currency),
				reason: clip(a.reason, 400),
				status: a.status,
				at: new Date(a.created_at).toISOString(),
				dateLabel: dateLabel(a.created_at, now, ctx.timezone),
				decidable: decidableBy(ctx.viewer.userId, account.capabilities, a),
			};
		}),
		audit: audit.map((a) => {
			const face = a.actor_user_id ? faces.get(a.actor_user_id) : undefined;
			const kind = typeof a.metadata?.kind === "string" ? a.metadata.kind.replace(/_/g, " ") : a.action.replace(/_/g, " ");
			return {
				id: a.id,
				actorName: clip(face?.name ?? "A member", 120),
				actorHandle: face?.handle ? clip(face.handle, 40) : null,
				action: a.action,
				amount: money(ctx, Number(a.amount_cents) || 0, a.currency),
				label: clip(`${face?.name ?? "A member"} · ${kind}`, 200),
				at: new Date(a.created_at).toISOString(),
				dateLabel: dateLabel(a.created_at, now, ctx.timezone),
			};
		}),
		viewerCapabilities: account.capabilities,
	};
}
// #endregion
