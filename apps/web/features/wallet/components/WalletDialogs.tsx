import type { ComponentChildren, JSX, VNode } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect, useMemo, useRef } from "preact/hooks";
import { Alert, CommitReviewBody, Dialog, ProgressBar } from "@projective/ui/feedback";
import "@ui/feedback/styles/commit-review.css";
import {
	Button,
	FormControl,
	InputText,
	NumberInput,
	Select,
	SelectButton,
} from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { useIsMobile } from "@projective/ui/hooks";
import { MetaLine } from "@projective/ui/display";
import { MoneyView } from "@projective/ui/display/money";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import { profileHref } from "@features/projects/core/routing.ts";
import { type WalletContext, WalletService } from "../core/WalletService.ts";
import {
	closeWalletDialog,
	newAttemptKey,
	openWalletDialog,
	walletAddedCardId,
	walletDialog,
} from "../core/wallet-state.ts";
import { returnFocusSelectors } from "../core/wallet-intent.ts";
import { methodName, MOVEMENTS, type ResolvedAction, ruleTitle } from "../core/wallet-home.ts";
import { type WalletRefusalContext, walletRefusalSentence } from "../core/wallet-refusal.ts";
import {
	ACTION_LABEL,
	categoryLabel,
	fundStateLabel,
	heldIn,
	isElsewhere,
} from "../core/wallet-model.ts";
import { formatMoney, toMajorUnits, toMinorUnits } from "../types/wallet-types.ts";
import type {
	DepositRuleView,
	FundableStage,
	LedgerLine,
	PaymentMethodView,
	PayoutDestination,
	PayoutScheduleView,
	PotMovementDirection,
	PotPurpose,
	RecurringRuleAction,
	SpendApprovalView,
	WalletAction,
	WalletActionResult,
	WalletLockCode,
	WalletOverview,
	WalletPotView,
	WalletRef,
	WalletScope,
	WalletSwitcher,
} from "../types/wallet-types.ts";
import type { WalletResult } from "../types/results.ts";
import {
	type DepositInterval,
	type OwnConversionPreview,
	SETTLEMENT_CURRENCIES,
	unpricedTicketsSentence,
} from "@projective/types/finance";
import {
	type CardOwnerScope,
	minCardPaymentFor,
	minWithdrawalFor,
	type WalletCardHandoff,
} from "@projective/types/finance";
import { StripeElementMount } from "@features/payments/components/StripeElementMount.tsx";
import { StripeElementPanel } from "@features/payments/components/StripeElementPanel.tsx";
import { PaymentsService } from "@features/payments/core/PaymentsService.ts";
import {
	type StripeReturn,
	stripeReturnOf,
	withoutStripeReturn,
} from "@features/payments/core/stripe-flow.ts";
import { useStripeCardSetup } from "@features/payments/hooks/useStripeElement.ts";
import {
	type StageFundingPlan,
	stageFundingPlan,
	stageLockSentence,
} from "@features/payments/core/stage-funding.ts";
import { ServiceFeeLine } from "@features/payments/components/ServiceFeeLine.tsx";
import {
	type LegalAcceptanceRequired,
	type LegalCommitStamp,
	readLegalAcceptanceRequired,
} from "@projective/types/legal";
import { CommitAcceptanceDialog } from "@features/legal/components/CommitAcceptanceDialog.tsx";
import { StepUpDialog } from "@features/auth/components/StepUpDialog.tsx";
import { useStepUp } from "@features/auth/hooks/useStepUp.ts";
import { runWithStepUp } from "@features/auth/core/two-step-client.ts";
import { AUTO_APPROVE_NOTE } from "@web/utils/escrow-copy.ts";
import { MONEY_FIELD, moneyDigits } from "@web/utils/money-field.ts";
import { ActionIcon, CategoryIcon, WalletGlyph } from "./wallet-glyphs.tsx";
import { LedgerTable } from "./LedgerTable.tsx";

/** The data every wallet dialog draws from. */
export interface WalletDialogData {
	overview: WalletOverview;
	switcher: WalletSwitcher;
	methods: PaymentMethodView[];
	destinations: PayoutDestination[];
	/** The current payout schedule, which its editor opens on. */
	schedule: PayoutScheduleView | null;
	/** The wallet's recurring deposits, which a rule's row action acts on; absent where none is listed. */
	rules?: readonly DepositRuleView[];
	approvals: SpendApprovalView[];
	query: WalletContext;
}

/** Where a finished movement offers to go back to — the flow that linked into it (`?back=`). */
export interface WalletReturn {
	href: string;
	label: string;
}

/** Props for {@link WalletDialogs}. */
export interface WalletDialogsProps extends WalletDialogData {
	resolve: (action: WalletAction) => ResolvedAction;
	/** A write succeeded; the refreshed overview, when the server returned one. */
	onChanged: (overview: WalletOverview | null) => void;
	/**
	 * Set when the page was opened by a wallet intent link carrying a way back (`wallet-intent.ts`,
	 * Decision #243): a movement's done step then offers it in place of "Done".
	 */
	returnTo?: WalletReturn | null;
}

type Position = "center" | "bottom";
type Outcome = WalletResult<{ result: WalletActionResult & WalletCardHandoff }>;
type Problems<F extends string> = Partial<Record<F, string>>;

const EXIT_MS = 300;

function useClosing(id: number) {
	const shown = useSignal(true);
	const release = () => setTimeout(() => closeWalletDialog(id), EXIT_MS);
	return {
		shown,
		close: () => {
			shown.value = false;
			release();
		},
		onVisibleChange: (v: boolean) => {
			if (!v) release();
		},
	};
}

/** The first rendered control matching one of `selectors`, best first; `null` when none is drawn. */
function openerOf(selectors: readonly string[]): HTMLElement | null {
	if (typeof document === "undefined") return null;
	for (const selector of selectors) {
		for (const el of document.querySelectorAll<HTMLElement>(selector)) {
			if (el.getClientRects().length > 0) return el;
		}
	}
	return null;
}

function Frame(
	props: {
		id: number;
		title: string;
		position: Position;
		footer: VNode;
		role?: "dialog" | "alertdialog";
		focusRef?: { current: HTMLElement | null };
		closing: ReturnType<typeof useClosing>;
		children: ComponentChildren;
	},
): JSX.Element {
	// A dialog a `?do=` link or a bank's redirect opened has no opener (Audit M2): it opens on its
	// title, and on close hands focus to the control that opens it, read at that moment.
	const linked = useMemo(() => {
		const open = walletDialog.peek();
		return open?.id === props.id && open.from === "link" ? open : null;
	}, [props.id]);
	const returnFocus = useMemo(() => {
		const selectors = linked ? returnFocusSelectors(linked) : [];
		return {
			get current(): HTMLElement | null {
				return openerOf(selectors);
			},
		};
	}, [linked]);
	return (
		<Dialog
			visible={props.closing.shown}
			header={props.title}
			footer={<div class="wlt-dlg__foot">{props.footer}</div>}
			position={props.position}
			width="var(--overlay-w-sm)"
			role={props.role}
			initialFocusRef={props.focusRef}
			initialFocus={linked ? "title" : "first"}
			returnFocusRef={linked ? returnFocus : undefined}
			class="wlt-dlg"
			onVisibleChange={props.closing.onVisibleChange}
		>
			<div class="wlt-dlg__body">{props.children}</div>
		</Dialog>
	);
}

function refuse(found: object, form: HTMLElement | null): boolean {
	if (Object.keys(found).length === 0) return false;
	setTimeout(() => form?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus(), 0);
	return true;
}

function failureOf(res: Outcome | null, ctx: WalletRefusalContext = {}): string {
	return walletRefusalSentence(
		res,
		ctx,
		"We couldn't confirm this went through. Check the balance before trying again.",
	);
}

/**
 * The business wallets among these — their names by business id, and the ones the reader owns — what a
 * business refusal may name and whom its ask is for.
 */
function businessRefusalContext(refs: readonly WalletRef[]): WalletRefusalContext {
	const businesses = refs.filter((r) => r.scope === "business");
	return {
		businesses: Object.fromEntries(businesses.map((r) => [r.id, r.name])),
		owned: businesses.filter((r) => r.role === "owner").map((r) => r.id),
	};
}

function refKey(scope: string, id: string): string {
	return `${scope}:${id}`;
}

function parseKey(key: string): { scope: WalletScope; id: string } {
	const at = key.indexOf(":");
	return { scope: key.slice(0, at) as WalletScope, id: key.slice(at + 1) };
}

/** A finished dialog: the figure it moved, as a `MoneyView` node, and what happened. */
function Done(
	{ amount, message }: { amount: ComponentChildren; message: string | null },
): JSX.Element {
	const mask = useMaskFigures();
	return (
		<div class="wlt-dlg__done" role="status">
			<span class="wlt-dlg__donemark" aria-hidden="true">
				<Icon name="check" size="md" />
			</span>
			{amount && <p class="wlt-dlg__amount">{amount}</p>}
			<p class="wlt-dlg__lead">{mask(message ?? "Done.")}</p>
		</div>
	);
}

// #region Locked
interface Locked {
	title: string;
	reason: string | null;
	mark: JSX.Element;
	fixHref?: string | null;
	fixLabel?: string | null;
}

/** What a locked automation control is called in the dialog that explains it. */
const LOCK_TITLE: Readonly<Record<WalletLockCode, string>> = {
	smoother_planned: "Income Smoother",
	conversion_not_priced: "Convert",
};

/** The mark a locked automation control's dialog wears. */
function lockMark(code: WalletLockCode): JSX.Element {
	return code === "conversion_not_priced"
		? <ActionIcon action="convert" size="md" />
		: <WalletGlyph name="smooth" size="md" />;
}

function LockedDialog(
	{ id, locked, position }: { id: number; locked: Locked; position: Position },
) {
	const closing = useClosing(id);
	return (
		<Frame
			id={id}
			title={locked.title}
			position={position}
			closing={closing}
			footer={
				<>
					{locked.fixHref && <a class="wlt-textlink ui-hit" href={locked.fixHref}>{locked.fixLabel}</a>}
					<Button variant="filled" label="Got it" onClick={closing.close} />
				</>
			}
		>
			<div class="wlt-dlg__locked">
				<span class="wlt-dlg__mark" aria-hidden="true">
					{locked.mark}
					<Icon name="lock" class="wlt-dlg__lock" />
				</span>
				<p class="wlt-dlg__lead">{locked.reason ?? "This isn't available right now."}</p>
			</div>
		</Frame>
	);
}
// #endregion

// #region Movements
/**
 * `card` — the Payment Element is on screen for a top-up's PaymentIntent; `settling` — Stripe accepted
 * the card and the dialog is waiting for the signed webhook to credit the wallet (never assumed).
 */
type MoveStep = "compose" | "review" | "sending" | "card" | "settling" | "done" | "error";

const CONSEQUENCE: Readonly<Partial<Record<WalletAction, string>>> = {
	distribute: "Each member is credited immediately by their agreed share. This can't be reversed.",
	fund_escrow:
		`The amount moves into escrow for the stage and is released to whoever does the work when you approve it. ${AUTO_APPROVE_NOTE} Unclaimed tickets are paid to whoever claims them.`,
	withdraw:
		"The money leaves Projective for your payout account, which pays it to your bank. This can't be reversed.",
	transfer: "The money moves between your wallets straight away. This can't be reversed.",
	top_up: "You'll enter a card next. The amount is added to this wallet once the payment clears.",
	convert:
		"The amount leaves this wallet and the converted amount arrives in your wallet in the other currency straight away. This can't be reversed.",
};

/** A figure in its own currency, exactly, as a {@link MoneyView} value: converting is never an estimate. */
function exactValue(minor: number, currency: string) {
	return { minor, currency, display: formatMoney(minor, currency), origin: null };
}

/** "1 GBP = 1.17 EUR": the mid-market rate a conversion used, stated the way it was applied. */
function rateText(preview: OwnConversionPreview): string {
	const rate = Number(preview.midRate).toLocaleString("en-GB", { maximumFractionDigits: 6 });
	return `1 ${preview.fromCurrency} = ${rate} ${preview.toCurrency}`;
}

/** When the rate a conversion used was observed, in the viewer's locale. */
function rateDate(iso: string): string {
	const at = new Date(iso);
	return Number.isNaN(at.getTime())
		? iso
		: at.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
}

function MoveDialog(
	props: WalletDialogData & {
		id: number;
		action: WalletAction;
		stageId?: string;
		position: Position;
		onChanged: (overview: WalletOverview | null) => void;
		returnTo?: WalletReturn | null;
	},
): JSX.Element {
	const { overview, switcher, action } = props;
	const closing = useClosing(props.id);
	/** A withdrawal asks for a recent authenticator code (Decision #729). */
	const stepUp = useStepUp();
	const step = useSignal<MoveStep>("compose");
	const amount = useSignal<number | null>(null);
	const destination = useSignal("");
	const method = useSignal("");
	const stageId = useSignal(props.stageId ?? "");
	const payBy = useSignal<"wallet" | "card">("wallet");
	const note = useSignal("");
	/** Convert (FBP DB18): the currency it buys, and what the database priced it at for the review step. */
	const toCurrency = useSignal("");
	const preview = useSignal<OwnConversionPreview | null>(null);
	const pricing = useSignal(false);
	const problems = useSignal<Problems<"amount" | "to" | "stage">>({});
	const outcome = useSignal<string | null>(null);
	const handoff = useSignal<WalletCardHandoff["payment"] | null>(null);
	/** A first funding asked for the Escrow Terms (LG3); Accept commits again carrying the version. */
	const escrowAsk = useSignal<LegalAcceptanceRequired | null>(null);
	const attempt = useRef("");
	const formRef = useRef<HTMLDivElement>(null);
	/** What the server says funding the chosen stage takes: the service fee, the card's charge, any refusal. */
	const stageTerms = useSignal<{ stageId: string; plan: StageFundingPlan } | null>(null);

	const held = heldIn(overview.available);
	const fundable: FundableStage[] = overview.business?.fundable ?? overview.personal?.fundable ??
		[];
	const byCard = action === "fund_escrow" && payBy.value === "card";
	const stage = fundable.find((s) => s.stageId === stageId.value) ?? null;
	const currency = action === "fund_escrow" && stage
		? heldIn(stage.amount).currency
		: held.currency;
	const minor = action === "fund_escrow"
		? (stage ? heldIn(stage.amount).minor : 0)
		: (toMinorUnits(amount.value, currency) ?? 0);
	const mask = useMaskFigures();
	const figure = mask(formatMoney(minor, currency));
	/** The figure on screen: exact in its own currency, so never re-projected or marked `≈`. */
	const amountFigure = <MoneyView value={exactValue(minor, currency)} exact size="figure" />;
	/** What the card is charged: the payment's own amount, which the smallest card payment can raise. */
	const cardFigure = handoff.value
		? <MoneyView value={handoff.value.amount} exact size="figure" />
		: amountFigure;
	const terms = stage && stageTerms.value?.stageId === stage.stageId ? stageTerms.value.plan : null;

	/**
	 * Read what funding a stage takes, priced in the project's own currency as this dialog pays it. The
	 * amount shown is already the whole of it; this adds the service fee inside it and the card's minimum.
	 */
	const readStageTerms = async (id: string) => {
		const chosen = fundable.find((s) => s.stageId === id);
		stageTerms.value = null;
		if (!chosen) return;
		const res = await PaymentsService.stageFundingQuote(
			chosen.projectRowId,
			chosen.stageId,
			heldIn(chosen.amount).currency,
		).catch(() => null);
		if (!res?.ok || !res.data || stageId.value !== id) return;
		stageTerms.value = {
			stageId: id,
			plan: stageFundingPlan(res.data.quote, res.data.funding, res.data.belowMinimum),
		};
	};
	useEffect(() => {
		if (action === "fund_escrow" && props.stageId) void readStageTerms(props.stageId);
	}, [props.id]);

	const source = { scope: overview.ref.scope, id: overview.ref.id };
	const walletName = overview.ref.scope === "personal" ? "Your wallet" : overview.ref.name;
	const accounts = switcher.accounts.filter((a) =>
		refKey(a.scope, a.id) !== refKey(source.scope, source.id) &&
		heldIn(a.available).currency === held.currency
	);
	const members = overview.team?.members ?? [];

	const targets = SETTLEMENT_CURRENCIES.filter((c) => c !== held.currency);
	const toLabel = action === "convert"
		? `Your ${toCurrency.value || "other"} wallet`
		: action === "transfer"
		? accounts.find((a) => refKey(a.scope, a.id) === destination.value)?.name ?? "another wallet"
		: action === "withdraw"
		? props.destinations.find((d) => d.id === method.value)?.label ?? "your default payout account"
		: action === "distribute"
		? `${members.length} ${members.length === 1 ? "member" : "members"}`
		: action === "fund_escrow"
		? (stage ? `${stage.stageName} · ${stage.projectTitle}` : "escrow")
		: walletName;
	const fromLabel = action === "top_up" || byCard ? "A card you enter next" : walletName;

	/**
	 * Price the conversion for the review step (`finance.preview_own_wallet_conversion`): the rate and its
	 * date, the conversion fee and the amount received are the database's, never computed here.
	 */
	const price = async (): Promise<boolean> => {
		pricing.value = true;
		const res = await WalletService.previewConversion({
			scope: source.scope,
			id: source.id,
			currency,
			toCurrency: toCurrency.value,
			amountMinor: minor,
		}).catch(() => null);
		pricing.value = false;
		if (res?.ok && res.data) {
			preview.value = res.data.preview;
			return true;
		}
		problems.value = { amount: res?.message ?? "That conversion couldn't be priced. Try again." };
		refuse(problems.value, formRef.current);
		return false;
	};

	const smallest = action === "withdraw"
		? minWithdrawalFor(currency)
		: action === "top_up"
		? minCardPaymentFor(currency)
		: 0;
	const smallestText = mask(formatMoney(smallest, currency));
	/** What the amount may be, said before it is refused: a withdrawal's and a card's smallest amounts. */
	const amountHint = smallest === 0
		? undefined
		: action === "withdraw"
		? `From ${smallestText}, with no withdrawal fee. If you're closing your account, you can withdraw a smaller balance in full.`
		: `From ${smallestText} by card.`;

	const review = async () => {
		const found: Problems<"amount" | "to" | "stage"> = {};
		if (action === "convert" && !toCurrency.value) {
			found.to = "Choose the currency to convert into.";
		}
		if (action === "convert") outcome.value = null;
		if (action === "fund_escrow" && !stage) found.stage = "Choose a stage to fund.";
		else if (action === "fund_escrow" && stage && stage.unpricedCount > 0) {
			found.stage = unpricedTicketsSentence(stage.unpricedCount);
		} else if (action === "fund_escrow" && terms?.blocked) {
			found.stage = terms.blocked;
		}
		if (action === "transfer" && !destination.value) found.to = "Choose where the money is going.";
		if (action !== "fund_escrow" && minor <= 0) found.amount = "Enter an amount.";
		else if (action !== "top_up" && !byCard && minor > held.minor) {
			found[action === "fund_escrow" ? "stage" : "amount"] = "That's more than this wallet holds.";
		} else if (minor < smallest && !(action === "withdraw" && minor === held.minor)) {
			// A whole balance below the minimum goes to the database, which knows whether the wallet is closing.
			found.amount = action === "withdraw"
				? `The smallest withdrawal is ${smallestText}.`
				: `The smallest card payment is ${smallestText}.`;
		}
		problems.value = found;
		if (refuse(found, formRef.current)) return;
		if (action === "convert" && !(await price())) return;
		attempt.current = newAttemptKey();
		step.value = "review";
	};
	const errorFor = (field: "amount" | "to" | "stage") => problems.value[field];

	const send = (legalAcceptance?: LegalCommitStamp): Promise<Outcome> => {
		const display = props.query.display ?? undefined;
		const target = { scope: source.scope, contextId: source.id, display };
		switch (action) {
			case "transfer": {
				const to = parseKey(destination.value);
				return WalletService.transfer({
					fromScope: source.scope,
					fromId: source.id,
					toScope: to.scope,
					toId: to.id,
					amountMinor: minor,
					currency,
					note: note.value.trim() || null,
					display,
					idempotencyKey: attempt.current,
				});
			}
			case "distribute":
				return WalletService.distribute({
					...target,
					amountMinor: minor,
					currency,
					idempotencyKey: attempt.current,
				});
			case "convert":
				return WalletService.convert({
					fromScope: source.scope,
					fromId: source.id,
					currency,
					toCurrency: toCurrency.value,
					amountMinor: minor,
					expectedReceiveMinor: preview.value?.toMinor ?? 0,
					display,
					idempotencyKey: attempt.current,
				});
			case "fund_escrow":
				return WalletService.fundEscrow({
					...target,
					stageId: stageId.value,
					amountMinor: minor,
					currency,
					legalAcceptance,
				});
			case "withdraw":
				return runWithStepUp(() =>
					WalletService.withdraw({
						...target,
						amountMinor: minor,
						currency,
						destinationId: method.value || null,
						instant: false,
						idempotencyKey: attempt.current,
					}), stepUp.request);
			default:
				return WalletService.topUp({
					...target,
					amountMinor: minor,
					currency,
					methodId: null,
					idempotencyKey: attempt.current,
				});
		}
	};

	const asked = (details: unknown): boolean => {
		const ask = readLegalAcceptanceRequired(details);
		if (!ask) return false;
		escrowAsk.value = ask;
		step.value = "review";
		return true;
	};

	const commit = async (legalAcceptance?: LegalCommitStamp) => {
		step.value = "sending";
		if (byCard && stage) {
			const intent = await PaymentsService.escrowLockIntent({
				projectId: stage.projectRowId,
				stageId: stage.stageId,
				expectedAmountMinor: minor,
				currency,
				idempotencyKey: attempt.current,
				legalAcceptance,
			}).catch(() => null);
			if (intent?.ok && intent.data) {
				handoff.value = intent.data;
				step.value = "card";
				return;
			}
			if (asked(intent?.details)) return;
			outcome.value = intent?.message ?? "The card payment couldn't be started.";
			step.value = "error";
			return;
		}
		const res = await send(legalAcceptance).catch(() => null);
		if (!res?.ok && asked(res?.details)) return;
		// The rate moved between the review and the press: re-price, so the holder confirms the new amount.
		if (
			!res?.ok && action === "convert" &&
			(res?.details as { reason?: string } | undefined)?.reason === "rate_changed"
		) {
			const repriced = await price();
			attempt.current = newAttemptKey();
			outcome.value = res?.message ?? null;
			step.value = repriced ? "review" : "compose";
			return;
		}
		if (res?.ok && action === "top_up" && res.data?.result?.payment) {
			// Nothing has been charged yet: the card is entered in Stripe's Element next.
			handoff.value = res.data.result.payment;
			step.value = "card";
			return;
		}
		if (res?.ok) {
			outcome.value = res.data?.result?.message ?? res.message ?? null;
			step.value = "done";
			props.onChanged(res.data?.result?.overview ?? null);
			return;
		}
		// The source and every destination it could have named: a business refusal names its business.
		outcome.value = failureOf(res, businessRefusalContext([overview.ref, ...accounts]));
		step.value = "error";
	};

	/**
	 * Stripe accepted the card; the wallet is credited only when the signed webhook settles the payment,
	 * so wait for THAT, then re-read the wallet. A slow webhook is said out loud, never papered over.
	 */
	const settle = async (paymentId: string) => {
		step.value = "settling";
		if (action === "fund_escrow") {
			const { outcome: lock, reason } = await PaymentsService.waitForLock(paymentId);
			const after = await WalletService.overview(props.query).catch(() => null);
			if (after?.ok && after.data) props.onChanged(after.data.overview);
			outcome.value = stageLockSentence(lock, reason);
			step.value = lock === "locked" || lock === "timeout" ? "done" : "error";
			return;
		}
		const settled = await PaymentsService.waitForSettlement(paymentId);
		const fresh = await WalletService.overview(props.query).catch(() => null);
		if (fresh?.ok && fresh.data) props.onChanged(fresh.data.overview);
		if (settled === "failed") {
			outcome.value = "The payment didn't go through. Nothing was added to your wallet.";
			step.value = "error";
			return;
		}
		outcome.value = settled === "succeeded"
			? "Added to your wallet."
			: "Your bank accepted the payment. It will appear in your wallet as soon as it clears.";
		step.value = "done";
	};

	// A top-up's review step charges nothing yet — the card is entered next — so it says so.
	const verb = action === "top_up" || byCard
		? "Continue to payment"
		: `${ACTION_LABEL[action]} ${figure}`;
	const footer = step.value === "compose"
		? (
			<>
				<Button variant="text" label="Cancel" onClick={closing.close} />
				<Button
					variant="filled"
					severity="accent"
					rounded
					label="Continue"
					loading={pricing.value}
					disabled={pricing.value}
					onClick={() => void review()}
				/>
			</>
		)
		: step.value === "done"
		? (props.returnTo
			// A navigation, so the step's one filled control in its href mode — a real link, never a
			// button that assigns `location`.
			? <Button variant="filled" href={props.returnTo.href} label={props.returnTo.label} />
			: <Button variant="filled" label="Done" onClick={closing.close} />)
		: step.value === "card" || step.value === "settling"
		? (
			<Button
				variant="text"
				label="Cancel"
				disabled={step.value === "settling"}
				onClick={closing.close}
			/>
		)
		: (
			<>
				<Button
					variant="text"
					label="Back"
					disabled={step.value === "sending"}
					onClick={() => {
						step.value = "compose";
					}}
				/>
				<Button
					variant="filled"
					severity="accent"
					rounded
					label={step.value === "error" ? "Try again" : verb}
					loading={step.value === "sending"}
					disabled={step.value === "sending"}
					onClick={() => void commit()}
				/>
			</>
		);

	return (
		<Frame
			id={props.id}
			title={ACTION_LABEL[action]}
			position={props.position}
			closing={closing}
			focusRef={formRef}
			footer={footer}
		>
			{step.value === "compose" && (
				<div class="wlt-form" ref={formRef}>
					<dl class="wlt-dlg__facts">
						<div class="wlt-dlg__fact">
							<dt>{action === "top_up" ? "Into" : "From"}</dt>
							<dd>
								{walletName}
								<span class="wlt-dlg__sub">
									<MoneyView value={overview.available} size="micro" /> available
								</span>
							</dd>
						</div>
					</dl>

					{action === "convert" && (
						<FormControl
							label="Into"
							error={errorFor("to")}
							status={errorFor("to") ? "invalid" : "default"}
						>
							{({ id, describedBy, status }) => (
								<Select
									id={id}
									aria-describedby={describedBy}
									status={status}
									options={targets.map((c) => ({ label: c, value: c }))}
									value={toCurrency.value}
									placeholder="Choose a currency"
									fluid
									onValueChange={(v) => {
										toCurrency.value = v;
									}}
								/>
							)}
						</FormControl>
					)}

					{action === "transfer" && (
						<FormControl
							label="To"
							hint={accounts.length === 0
								? `You have no other ${held.currency} wallet.`
								: undefined}
							hintMode="inline"
							error={errorFor("to")}
							status={errorFor("to") ? "invalid" : "default"}
						>
							{({ id, describedBy, status }) => (
								<Select
									id={id}
									aria-describedby={describedBy}
									status={status}
									options={accounts.map((a) => ({
										label: a.scope === "personal" ? "Your wallet" : a.name,
										value: refKey(a.scope, a.id),
									}))}
									value={destination.value}
									placeholder="Choose a wallet"
									disabled={accounts.length === 0}
									fluid
									onValueChange={(v) => {
										destination.value = v;
									}}
								/>
							)}
						</FormControl>
					)}

					{action === "withdraw" && props.destinations.length > 0 && (
						<FormControl label="To">
							{({ id }) => (
								<Select
									id={id}
									options={props.destinations.map((d) => ({ label: d.label, value: d.id }))}
									value={method.value}
									placeholder="Your default payout account"
									fluid
									onValueChange={(v) => {
										method.value = v;
									}}
								/>
							)}
						</FormControl>
					)}

					{action === "fund_escrow" && (
						<FormControl
							label="Stage"
							hint={stage
								? `${stage.ticketCount} ${
									stage.ticketCount === 1 ? "ticket" : "tickets"
								} at their agreed prices`
								: fundable.length === 0
								? "No stage is waiting for funding."
								: undefined}
							hintMode="inline"
							error={errorFor("stage") ?? terms?.blocked ?? undefined}
							status={errorFor("stage") || terms?.blocked ? "invalid" : "default"}
						>
							{({ id, describedBy, status }) => (
								<Select
									id={id}
									aria-describedby={describedBy}
									status={status}
									options={fundable.map((s) => ({
										label: `${s.stageName} · ${s.projectTitle}`,
										value: s.stageId,
									}))}
									value={stageId.value}
									placeholder="Choose a stage"
									fluid
									onValueChange={(v) => {
										stageId.value = v;
										void readStageTerms(v);
									}}
								/>
							)}
						</FormControl>
					)}

					{action === "fund_escrow"
						? stage && (
							<>
								<p class="wlt-dlg__amountline">{amountFigure}</p>
								{terms && <ServiceFeeLine fee={terms.serviceFee} note={terms.serviceFeeNote} />}

								<FormControl label="Pay">
									{() => (
										<SelectButton
											options={[
												{ label: "From this wallet", value: "wallet" },
												{ label: "By card", value: "card" },
											]}
											value={payBy.value}
											onValueChange={(v) => {
												payBy.value = v === "card" ? "card" : "wallet";
											}}
										/>
									)}
								</FormControl>
							</>
						)
						: (
							<FormControl
								label={`Amount (${currency})`}
								hint={amountHint}
								hintMode="inline"
								error={errorFor("amount")}
								status={errorFor("amount") ? "invalid" : "default"}
							>
								{({ id, describedBy, status }) => (
									<NumberInput
										id={id}
										aria-describedby={describedBy}
										status={status}
										value={amount.value}
										{...MONEY_FIELD}
										{...moneyDigits(currency)}
										fluid
										onValueChange={(v) => {
											amount.value = v;
										}}
									/>
								)}
							</FormControl>
						)}

					{action === "distribute" && members.length > 0 && (
						<div class="wlt-dlg__split">
							<p class="wlt-dlg__splithead">Split by agreed stakes</p>
							<ul class="wlt-dlg__members">
								{members.map((m) => (
									<li key={m.userId} class="wlt-dlg__member">
										<span>{m.name}</span>
										<span class="wlt-dlg__stake">{(m.stakeBp / 100).toLocaleString("en-GB")}%</span>
									</li>
								))}
							</ul>
						</div>
					)}

					{action === "transfer" && (
						<FormControl label="Note" hint="Optional">
							{({ id, describedBy }) => (
								<InputText
									id={id}
									aria-describedby={describedBy}
									value={note.value}
									fluid
									onValueChange={(v) => {
										note.value = v;
									}}
								/>
							)}
						</FormControl>
					)}
				</div>
			)}

			{action === "convert" && preview.value &&
				(step.value === "review" || step.value === "sending" || step.value === "error") && (
				<div class="wlt-review">
					<dl class="wlt-dlg__facts">
						<div class="wlt-dlg__fact">
							<dt>You send</dt>
							<dd>
								<MoneyView
									value={exactValue(preview.value.fromMinor, preview.value.fromCurrency)}
									exact
									size="figure"
								/>
							</dd>
						</div>
						<div class="wlt-dlg__fact">
							<dt>Conversion fee</dt>
							<dd>
								<MoneyView
									value={exactValue(preview.value.spreadMinor, preview.value.fromCurrency)}
									exact
									size="micro"
								/>
							</dd>
						</div>
						<div class="wlt-dlg__fact">
							<dt>You receive</dt>
							<dd>
								<MoneyView
									value={exactValue(preview.value.toMinor, preview.value.toCurrency)}
									exact
									size="figure"
								/>
							</dd>
						</div>
					</dl>
					<CommitReviewBody
						rows={[
							{ label: "From", value: fromLabel },
							{ label: "Into", value: toLabel },
							{ label: "Rate", value: rateText(preview.value), tabular: true },
							{ label: "Rate as of", value: rateDate(preview.value.rateAsOf), tabular: true },
							{
								label: "Fee rate",
								value: `${
									(preview.value.spreadBp / 100).toLocaleString("en-GB")
								}% of the amount converted`,
								tabular: true,
							},
						]}
						consequence={CONSEQUENCE.convert}
						notice={(step.value === "error" || outcome.value) && (
							<Alert severity={step.value === "error" ? "danger" : "warning"}>
								{outcome.value}
							</Alert>
						)}
					/>
				</div>
			)}

			{action !== "convert" &&
				(step.value === "review" || step.value === "sending" || step.value === "error") && (
				<CommitReviewBody
					total={amountFigure}
					rows={[
						{ label: "From", value: fromLabel },
						{ label: "To", value: toLabel },
						...(terms?.serviceFee
							? [{
								label: "Service fee, included",
								value: mask(terms.serviceFee.display),
								tabular: true,
							}]
							: []),
						...(byCard && terms?.cardLine
							? [{ label: "Card payment", value: mask(terms.cardLine) }]
							: []),
						...(action === "transfer" && note.value.trim()
							? [{ label: "Note", value: note.value.trim() }]
							: []),
					]}
					consequence={CONSEQUENCE[action]}
					notice={step.value === "error" && <Alert severity="danger">{outcome.value}</Alert>}
				/>
			)}

			{step.value === "card" && handoff.value && (
				<div class="wlt-review">
					<p class="wlt-dlg__amount">{cardFigure}</p>
					{terms?.cardLine && <p class="wlt-dlg__lead">{mask(terms.cardLine)}</p>}
					<StripeElementPanel
						mode="payment"
						clientSecret={handoff.value.clientSecret}
						publishableKey={handoff.value.publishableKey}
						amount={handoff.value.amount}
						submitLabel={`Pay ${mask(handoff.value.amount.display)}`}
						onOutcome={(result) => {
							if (result.ok) void settle(handoff.value!.paymentId);
						}}
					/>
				</div>
			)}

			{step.value === "settling" && (
				<div class="wlt-review" role="status" aria-live="polite">
					<p class="wlt-dlg__amount">{cardFigure}</p>
					<p class="wlt-dlg__lead">Confirming the payment with your bank…</p>
				</div>
			)}

			{step.value === "done" && <Done amount={amountFigure} message={outcome.value} />}
			{action === "fund_escrow" && (
				<CommitAcceptanceDialog
					request={escrowAsk}
					onAccept={(stamp) => void commit(stamp)}
				/>
			)}
			{action === "withdraw" && <StepUpDialog controller={stepUp} action="withdraw money" />}
		</Frame>
	);
}
// #endregion

// #region Configuration
const INTERVALS = [
	{ label: "Weekly", value: "weekly" },
	{ label: "Monthly", value: "monthly" },
];

/** A business wallet's floor top-up: runs each time the balance crosses below its floor (Billing). */
const BUSINESS_INTERVALS = [...INTERVALS, { label: "Below the floor", value: "below_floor" }];

const PAYOUT_MODES = [
	{ label: "Manual", value: "manual" },
	{ label: "Weekly", value: "scheduled_weekly" },
	{ label: "Monthly", value: "scheduled_monthly" },
	{ label: "Threshold", value: "threshold" },
];

function ConfigDialog(
	props: WalletDialogData & {
		id: number;
		action: WalletAction;
		position: Position;
		onChanged: (overview: WalletOverview | null) => void;
	},
): JSX.Element {
	const { overview, action } = props;
	const closing = useClosing(props.id);
	const phase = useSignal<"form" | "saving" | "done">("form");
	const schedule = action === "set_payout" ? props.schedule : null;
	const threshold = schedule?.threshold ? heldIn(schedule.threshold) : null;
	const amount = useSignal<number | null>(
		threshold ? toMajorUnits(threshold.minor, threshold.currency) : null,
	);
	const interval = useSignal("monthly");
	const fundingMethods = props.methods.filter((m) =>
		m.methodRole !== "payout" && m.status === "active"
	);
	// A card saved a moment ago is the one a new recurring deposit most likely means to charge.
	const added = walletAddedCardId.peek();
	const source = useSignal(added && fundingMethods.some((m) => m.id === added) ? added : "");
	const mode = useSignal<string>(schedule?.mode ?? "scheduled_monthly");
	const destination = useSignal(
		props.destinations.find((d) => d.label === schedule?.destinationLabel)?.id ?? "",
	);
	const problems = useSignal<Problems<"amount">>({});
	const failure = useSignal<string | null>(null);
	const outcome = useSignal<string | null>(null);
	const formRef = useRef<HTMLDivElement>(null);
	const errorFor = (field: "amount") => problems.value[field];

	const currency = heldIn(overview.available).currency;
	const display = props.query.display ?? undefined;
	const base = { scope: overview.ref.scope, contextId: overview.ref.id, display };
	const needsAmount = action === "new_recurring" ||
		(action === "set_payout" && mode.value === "threshold");

	const save = async () => {
		const minor = toMinorUnits(amount.value, currency) ?? 0;
		const found: Problems<"amount"> = {};
		if (needsAmount && minor <= 0) found.amount = "Enter an amount.";
		if (action === "new_recurring" && !source.value) {
			found.amount = found.amount ?? "Choose a saved card to charge.";
		}
		problems.value = found;
		if (refuse(found, formRef.current)) return;

		phase.value = "saving";
		failure.value = null;
		const res: Outcome = action === "new_recurring"
			? await WalletService.addRecurring({
				...base,
				amountMinor: minor,
				currency,
				interval: interval.value as DepositInterval,
				sourceMethodId: source.value || null,
			})
			: await WalletService.setPayout({
				...base,
				mode: mode.value as "manual" | "scheduled_weekly" | "scheduled_monthly" | "threshold",
				thresholdMinor: mode.value === "threshold" ? minor : null,
				destinationId: destination.value || null,
				instant: schedule?.instant ?? false,
			});

		if (res.ok) {
			outcome.value = res.data?.result?.message ?? res.message ?? "Saved.";
			phase.value = "done";
			props.onChanged(res.data?.result?.overview ?? null);
			return;
		}
		failure.value = walletRefusalSentence(
			res,
			businessRefusalContext([overview.ref]),
			"That didn't save. Nothing has changed.",
		);
		phase.value = "form";
	};

	const footer = phase.value === "done"
		? <Button variant="filled" label="Done" onClick={closing.close} />
		: (
			<>
				<Button
					variant="text"
					label="Cancel"
					disabled={phase.value === "saving"}
					onClick={closing.close}
				/>
				<Button
					variant="filled"
					label="Save"
					loading={phase.value === "saving"}
					disabled={phase.value === "saving"}
					onClick={() => void save()}
				/>
			</>
		);

	return (
		<Frame
			id={props.id}
			title={ACTION_LABEL[action]}
			position={props.position}
			closing={closing}
			focusRef={formRef}
			footer={footer}
		>
			{phase.value === "done"
				? <Done amount={null} message={outcome.value} />
				: (
					<div class="wlt-form" ref={formRef}>
						{action === "new_recurring" && (
							<>
								<FormControl label="How often">
									{({ id }) => (
										<SelectButton
											id={id}
											options={overview.ref.scope === "business" ? BUSINESS_INTERVALS : INTERVALS}
											value={interval.value}
											onValueChange={(v) => {
												if (typeof v === "string") interval.value = v;
											}}
										/>
									)}
								</FormControl>
								<FormControl
									label="Charge"
									hint={fundingMethods.length === 0
										? "Save a card first — Add card, in the wallet's actions."
										: "Charged automatically each time; the first charge is one interval from now."}
									hintMode={fundingMethods.length === 0 ? "inline" : "popover"}
								>
									{({ id, describedBy }) => (
										<Select
											id={id}
											aria-describedby={describedBy}
											options={fundingMethods.map((m) => ({ label: methodName(m), value: m.id }))}
											value={source.value}
											placeholder="Choose a saved card"
											disabled={fundingMethods.length === 0}
											fluid
											onValueChange={(v) => {
												source.value = v;
											}}
										/>
									)}
								</FormControl>
							</>
						)}

						{action === "set_payout" && (
							<>
								<FormControl label="When money leaves">
									{({ id }) => (
										<SelectButton
											id={id}
											options={PAYOUT_MODES}
											value={mode.value}
											onValueChange={(v) => {
												if (typeof v === "string") mode.value = v;
											}}
										/>
									)}
								</FormControl>
								{props.destinations.length > 0 && (
									<FormControl label="To">
										{({ id }) => (
											<Select
												id={id}
												options={props.destinations.map((d) => ({ label: d.label, value: d.id }))}
												value={destination.value}
												placeholder="Your default payout account"
												fluid
												onValueChange={(v) => {
													destination.value = v;
												}}
											/>
										)}
									</FormControl>
								)}
							</>
						)}


						{needsAmount && (
							<FormControl
								label={action === "new_recurring"
									? `Amount each time (${currency})`
									: action === "set_payout"
									? `Pay out once it reaches (${currency})`
									: `Amount (${currency})`}
								error={errorFor("amount")}
								status={errorFor("amount") ? "invalid" : "default"}
							>
								{({ id, describedBy, status }) => (
									<NumberInput
										id={id}
										aria-describedby={describedBy}
										status={status}
										value={amount.value}
										{...MONEY_FIELD}
										{...moneyDigits(currency)}
										fluid
										onValueChange={(v) => {
											amount.value = v;
										}}
									/>
								)}
							</FormControl>
						)}

						{failure.value && <Alert severity="danger">{failure.value}</Alert>}
					</div>
				)}
		</Frame>
	);
}
// #endregion

// #region Add payment method
/** Whose card a wallet saves: a team or business vault's own, otherwise the person's. */
function cardOwnerOf(
	overview: WalletOverview,
): { scope: CardOwnerScope; contextId: string | null } {
	const scope: CardOwnerScope = overview.ref.scope === "team" || overview.ref.scope === "business"
		? overview.ref.scope
		: "personal";
	return { scope, contextId: scope === "personal" ? null : overview.ref.id };
}

/**
 * Add payment method: the card form on screen the moment the dialog opens, Save in the footer.
 *
 * Stripe's deferred-intent flow: the Payment Element mounts before any SetupIntent exists, and Save
 * runs `elements.submit()` → the wallet's own `add_method` action (which authorises the owner and
 * opens the SetupIntent) → `stripe.confirmSetup` → `POST /api/finance/cards/confirm`, where the server
 * re-reads the SetupIntent from Stripe and records the card. The new card is published through
 * `walletAddedCardId` so the methods list marks it and the Recurring deposit picker opens on it.
 */
function AddCardDialog(
	props: WalletDialogData & {
		id: number;
		position: Position;
		onChanged: (overview: WalletOverview | null) => void;
		/** Why the bank's redirect did not save the card, said once as the dialog reopens. */
		notice?: string;
	},
): JSX.Element {
	const { overview } = props;
	const closing = useClosing(props.id);
	const phase = useSignal<"entry" | "saving" | "done">("entry");
	/** The SetupIntent Stripe confirmed — kept so a failed record retries the record, never the card. */
	const confirmed = useSignal<string | null>(null);
	const failure = useSignal<string | null>(props.notice ?? null);
	const outcome = useSignal<string | null>(null);

	const card = useStripeCardSetup({
		enabled: phase.value !== "done",
		currency: heldIn(overview.available).currency,
		createIntent: async () => {
			const res = await WalletService.addMethod({
				scope: overview.ref.scope,
				contextId: overview.ref.id,
				display: props.query.display ?? undefined,
				methodRole: "funding",
			}).catch(() => null);
			const setup = res?.ok ? res.data?.result?.setup : undefined;
			return setup
				? { ok: true, setupIntentId: setup.setupIntentId, clientSecret: setup.clientSecret }
				: {
					ok: false,
					message: res?.message ?? Object.values(res?.errors ?? {})[0] ??
						"Couldn't start saving the card. Try again.",
				};
		},
	});

	/** The server re-reads the SetupIntent from Stripe and records the card it saved. */
	const record = async (setupIntentId: string) => {
		phase.value = "saving";
		failure.value = null;
		const saved = await PaymentsService.confirmCard({ setupIntentId, ...cardOwnerOf(overview) });
		if (!saved.ok || !saved.data) {
			failure.value = saved.message ?? "The card couldn't be saved. Try again.";
			phase.value = "entry";
			return;
		}
		walletAddedCardId.value = saved.data.methodId;
		props.onChanged(null);
		outcome.value = `${
			methodName({ label: null, brand: saved.data.brand, last4: saved.data.last4 })
		} saved.`;
		phase.value = "done";
	};

	const save = async () => {
		if (confirmed.value) return record(confirmed.value);
		failure.value = null;
		const result = await card.confirm();
		if (!result.ok) return;
		confirmed.value = result.id;
		await record(result.id);
	};

	const busy = card.confirming.value || phase.value === "saving";
	const footer = phase.value === "done"
		? <Button variant="filled" label="Done" onClick={closing.close} />
		: (
			<>
				<Button variant="text" label="Cancel" disabled={busy} onClick={closing.close} />
				<Button
					variant="filled"
					label={confirmed.value ? "Try again" : "Save card"}
					loading={busy}
					disabled={busy || (!confirmed.value && !card.canConfirm.value)}
					onClick={() => void save()}
				/>
			</>
		);

	return (
		<Frame
			id={props.id}
			title={ACTION_LABEL.add_method}
			position={props.position}
			closing={closing}
			footer={footer}
		>
			{phase.value === "done"
				? <Done amount={null} message={outcome.value} />
				: (
					<div class="wlt-form">
						<StripeElementMount controller={card} />
						{failure.value && <Alert severity="danger">{failure.value}</Alert>}
					</div>
				)}
		</Frame>
	);
}

/**
 * Finish what a bank's redirect (3-D Secure) interrupted. A saved card is recorded for the wallet in
 * view — the server re-reads the SetupIntent, so `redirect_status` is only a prompt — and marked; a
 * card that was not saved reopens Add payment method with the reason. A top-up's card is credited
 * by the signed webhook, so the wallet is only re-read.
 */
async function settleStripeReturn(back: StripeReturn, props: WalletDialogsProps): Promise<void> {
	if (back.kind === "payment") {
		props.onChanged(null);
		return;
	}
	const saved = back.status === "failed" ? null : await PaymentsService.confirmCard({
		setupIntentId: back.intentId,
		...cardOwnerOf(props.overview),
	});
	if (saved?.ok && saved.data) {
		walletAddedCardId.value = saved.data.methodId;
		props.onChanged(null);
		return;
	}
	openWalletDialog({
		kind: "action",
		action: "add_method",
		from: "link",
		notice: saved?.message ??
			"Your bank didn't confirm the card, so it wasn't saved. Try again or use another card.",
	});
}
// #endregion

// #region Expand
/**
 * A wallet section at full width, opened from its Expand (Decision #337, ruling E3 FA (h)): the same
 * table the page draws, never a different document. It is a bottom sheet on a phone and centred at
 * `--overlay-w-xl` from `--bp-md` (wallet-analytics.css), with no footer, as nothing in it commits.
 * It opens only from its Expand, which takes focus back when it closes.
 */
function ExpandLedgerDialog(
	{ id, lines, position }: { id: number; lines: readonly LedgerLine[]; position: Position },
): JSX.Element {
	const closing = useClosing(id);
	return (
		<Dialog
			visible={closing.shown}
			header="Recent transactions"
			position={position}
			width="var(--overlay-w-xl)"
			class="wlt-expand-dlg"
			onVisibleChange={closing.onVisibleChange}
		>
			<LedgerTable
				lines={lines}
				label={lines.length === 1
					? "The newest transaction"
					: `The newest ${lines.length} transactions`}
			/>
		</Dialog>
	);
}
// #endregion

// #region Transaction detail
function LineDialog(
	{ id, line, position }: { id: number; line: LedgerLine; position: Position },
): JSX.Element {
	const closing = useClosing(id);
	const credit = line.direction === "credit";
	const when = new Date(line.at);
	const origin = line.amount.origin;
	const elsewhere = isElsewhere(line.href);
	return (
		<Frame
			id={id}
			title={credit ? "Money in" : "Money out"}
			position={position}
			closing={closing}
			footer={
				<>
					{elsewhere && (
						<a class="wlt-textlink ui-hit" href={line.href!}>Open {line.refKind ?? "details"}</a>
					)}
					<Button variant="filled" label="Done" onClick={closing.close} />
				</>
			}
		>
			<div class="wlt-detail">
				<span class="wlt-detail__mark" data-category={line.category} aria-hidden="true">
					<CategoryIcon category={line.category} size="md" />
				</span>
				<p class="wlt-detail__amount">
					<MoneyView
						value={line.amount}
						size="figure"
						sign={credit ? "+" : "−"}
						tone={credit ? "credit" : "default"}
						hideOrigin
					/>
				</p>
				<p class="wlt-detail__title">{line.title}</p>
				<dl class="wlt-dlg__facts">
					<div class="wlt-dlg__fact">
						<dt>Status</dt>
						<dd>{fundStateLabel(line.fundState)}</dd>
					</div>
					<div class="wlt-dlg__fact">
						<dt>Category</dt>
						<dd>{categoryLabel(line.category)}</dd>
					</div>
					{line.counterparty && (
						<div class="wlt-dlg__fact">
							<dt>{credit ? "From" : "To"}</dt>
							<dd>
								{line.counterpartyHandle
									? (
										<a class="wlt-textlink ui-hit" href={profileHref(line.counterpartyHandle)}>
											{line.counterparty}
										</a>
									)
									: line.counterparty}
							</dd>
						</div>
					)}
					<div class="wlt-dlg__fact">
						<dt>Date</dt>
						<dd>
							<time dateTime={line.at}>
								{Number.isFinite(when.getTime())
									? when.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
									: line.dateLabel}
							</time>
						</dd>
					</div>
					{origin && (
						<div class="wlt-dlg__fact">
							<dt>Original</dt>
							<dd>
								<MoneyView
									value={{
										minor: origin.minor,
										currency: origin.currency,
										display: origin.display,
										origin: null,
									}}
									exact
									size="micro"
								/>{" "}
								{origin.currency} · 1 {origin.currency} ={" "}
								{origin.fxRate.toLocaleString("en-GB", { maximumFractionDigits: 4 })}{" "}
								{line.amount.currency}
							</dd>
						</div>
					)}
					{line.refId && (
						<div class="wlt-dlg__fact">
							<dt>Reference</dt>
							<dd class="wlt-mono">{line.refId}</dd>
						</div>
					)}
				</dl>
			</div>
		</Frame>
	);
}
// #endregion

// #region Spend approval
function ApprovalDialog(
	props: {
		id: number;
		approval: SpendApprovalView;
		overview: WalletOverview;
		query: WalletContext;
		position: Position;
		onChanged: (overview: WalletOverview | null) => void;
	},
): JSX.Element {
	const { approval } = props;
	const closing = useClosing(props.id);
	const phase = useSignal<"ask" | "sending" | "done">("ask");
	const outcome = useSignal<string | null>(null);
	const failure = useSignal<string | null>(null);

	const decide = async (decision: "approve" | "reject") => {
		phase.value = "sending";
		failure.value = null;
		const res = await WalletService.decideSpend({
			scope: props.overview.ref.scope,
			contextId: props.overview.ref.id,
			approvalId: approval.id,
			decision,
			display: props.query.display ?? undefined,
		});
		if (res.ok) {
			outcome.value = res.data?.result?.message ??
				(decision === "approve" ? "Request approved." : "Request declined.");
			phase.value = "done";
			props.onChanged(res.data?.result?.overview ?? null);
			return;
		}
		failure.value = res.message ?? "That decision didn't go through. Nothing has changed.";
		phase.value = "ask";
	};

	return (
		<Frame
			id={props.id}
			title="Spend request"
			position={props.position}
			closing={closing}
			footer={phase.value === "done"
				? <Button variant="filled" label="Done" onClick={closing.close} />
				: (
					<>
						<Button
							variant="text"
							severity="danger"
							label="Decline"
							disabled={phase.value === "sending"}
							onClick={() => void decide("reject")}
						/>
						<Button
							variant="filled"
							label="Approve"
							loading={phase.value === "sending"}
							disabled={phase.value === "sending"}
							onClick={() => void decide("approve")}
						/>
					</>
				)}
		>
			{phase.value === "done"
				? <Done amount={null} message={outcome.value} />
				: (
					<div class="wlt-review">
						<p class="wlt-dlg__amount">
							<MoneyView value={approval.amount} size="figure" />
						</p>
						<dl class="wlt-dlg__facts">
							<div class="wlt-dlg__fact">
								<dt>From</dt>
								<dd>
									{approval.requesterHandle
										? (
											<a class="wlt-textlink ui-hit" href={profileHref(approval.requesterHandle)}>
												{approval.requesterName}
											</a>
										)
										: approval.requesterName}
								</dd>
							</div>
							<div class="wlt-dlg__fact">
								<dt>Requested</dt>
								<dd>{approval.dateLabel}</dd>
							</div>
							{approval.reason && (
								<div class="wlt-dlg__fact">
									<dt>For</dt>
									<dd>{approval.reason}</dd>
								</div>
							)}
						</dl>
						{failure.value && <Alert severity="danger">{failure.value}</Alert>}
					</div>
				)}
		</Frame>
	);
}
// #endregion

// #region Recurring rules
/** Each rule action's title and the commit that does it. */
const RULE_COMMIT: Readonly<Record<RecurringRuleAction, { title: string; commit: string }>> = {
	pause_recurring: { title: "Pause top-up", commit: "Pause" },
	resume_recurring: { title: "Resume top-up", commit: "Resume" },
	edit_recurring: { title: "Change amount", commit: "Save" },
	archive_recurring: { title: "Remove top-up", commit: "Remove" },
};

/**
 * One recurring deposit's row action (FCA A13, FBP UI3): pause it, resume it, change its amount or
 * remove it, through `finance.update_deposit_rule`. A change that can lead to a charge (resuming, a new
 * amount) puts the rule on the editor's authority — the door records them as its author and re-checks
 * the card — so those say so before the commit. A configuration commit: tier 3, one filled button.
 */
function RuleDialog(
	props: WalletDialogData & {
		id: number;
		action: RecurringRuleAction;
		rule: DepositRuleView;
		position: Position;
		onChanged: (overview: WalletOverview | null) => void;
	},
): JSX.Element {
	const { overview, rule, action } = props;
	const closing = useClosing(props.id);
	const phase = useSignal<"form" | "saving" | "done">("form");
	const held = heldIn(rule.amount);
	const amount = useSignal<number | null>(toMajorUnits(held.minor, held.currency));
	const problems = useSignal<Problems<"amount">>({});
	const failure = useSignal<string | null>(null);
	const outcome = useSignal<string | null>(null);
	const formRef = useRef<HTMLDivElement>(null);
	const name = ruleTitle(rule.interval);
	const card = rule.sourceLabel ?? "its saved card";
	const personal = overview.ref.scope === "personal";
	const target = {
		scope: overview.ref.scope,
		contextId: overview.ref.id,
		display: props.query.display ?? undefined,
		ruleId: rule.id,
	};
	/** Resuming or re-pricing is the editor's consent to the charges that follow. */
	const authority = personal
		? `From its next run it charges your card, ${card}, on your authority.`
		: `From its next run it charges ${card} on your authority. The card must be your own or ${overview.ref.name}'s.`;
	const lead = action === "pause_recurring"
		? `The ${name.toLowerCase()} stops charging ${card} until it's resumed. Nothing already paid changes.`
		: action === "archive_recurring"
		? `The ${name.toLowerCase()} stops for good and nothing more is charged to ${card}. Its past deposits stay in your history.`
		: authority;

	const save = async () => {
		let res: Outcome;
		if (action === "edit_recurring") {
			const minor = toMinorUnits(amount.value, held.currency) ?? 0;
			const found: Problems<"amount"> = minor > 0 ? {} : { amount: "Enter an amount." };
			problems.value = found;
			if (refuse(found, formRef.current)) return;
			phase.value = "saving";
			failure.value = null;
			res = await WalletService.changeRecurringAmount({
				...target,
				amountMinor: minor,
				currency: held.currency,
			});
		} else {
			phase.value = "saving";
			failure.value = null;
			res = await WalletService.changeRecurring({ ...target, action });
		}
		if (res.ok) {
			outcome.value = res.data?.result?.message ?? res.message ?? "Saved.";
			phase.value = "done";
			props.onChanged(res.data?.result?.overview ?? null);
			return;
		}
		failure.value = walletRefusalSentence(
			res,
			businessRefusalContext([overview.ref]),
			"That didn't save. Nothing has changed.",
		);
		phase.value = "form";
	};

	const footer = phase.value === "done"
		? <Button variant="filled" label="Done" onClick={closing.close} />
		: (
			<>
				<Button
					variant="text"
					label="Cancel"
					disabled={phase.value === "saving"}
					onClick={closing.close}
				/>
				<Button
					variant="filled"
					label={RULE_COMMIT[action].commit}
					loading={phase.value === "saving"}
					disabled={phase.value === "saving"}
					onClick={() => void save()}
				/>
			</>
		);

	return (
		<Frame
			id={props.id}
			title={RULE_COMMIT[action].title}
			position={props.position}
			closing={closing}
			focusRef={formRef}
			footer={footer}
		>
			{phase.value === "done"
				? <Done amount={null} message={outcome.value} />
				: (
					<div class="wlt-form" ref={formRef}>
						<MetaLine
							items={[
								name,
								{
									text: rule.amount.display,
									tabular: true,
									node: <MoneyView value={rule.amount} size="micro" hideOrigin />,
								},
								rule.active ? rule.nextRunLabel : "Paused",
							]}
						/>
						<p class="wlt-dlg__lead">{lead}</p>
						{action === "edit_recurring" && (
							<FormControl
								label={`Amount each time (${held.currency})`}
								error={problems.value.amount}
								status={problems.value.amount ? "invalid" : "default"}
							>
								{({ id, describedBy, status }) => (
									<NumberInput
										id={id}
										aria-describedby={describedBy}
										status={status}
										value={amount.value}
										{...MONEY_FIELD}
										{...moneyDigits(held.currency)}
										fluid
										onValueChange={(v) => {
											amount.value = v;
										}}
									/>
								)}
							</FormControl>
						)}
						{failure.value && <Alert severity="danger">{failure.value}</Alert>}
					</div>
				)}
		</Frame>
	);
}
// #endregion

// #region Pots
type PotScreen =
	| { step: "list" }
	| { step: "edit"; potId: string | null }
	| { step: "move"; potId: string };

const POT_PURPOSES: ReadonlyArray<{ label: string; value: PotPurpose }> = [
	{ label: "Tax", value: "tax" },
	{ label: "Savings", value: "savings" },
	{ label: "Goal", value: "goal" },
	{ label: "General", value: "general" },
];

const POT_DIRECTIONS: ReadonlyArray<{ label: string; value: PotMovementDirection }> = [
	{ label: "Set aside", value: "in" },
	{ label: "Release", value: "out" },
];

/** What a pot is for, as its row says it. */
function purposeLabel(purpose: PotPurpose): string {
	if (purpose === "promotion") return "Set aside for a promotion";
	return POT_PURPOSES.find((p) => p.value === purpose)?.label ?? "Pot";
}

/** How far a pot is to its goal, as a whole percent floored and capped at 100; `null` with no goal. */
export function potGoalPercent(pot: Pick<WalletPotView, "balance" | "goal">): number | null {
	if (!pot.goal) return null;
	const goal = heldIn(pot.goal).minor;
	if (goal <= 0) return null;
	return Math.min(100, Math.floor((Math.max(0, heldIn(pot.balance).minor) * 100) / goal));
}

/** A pot's share of matured income, as the percent its row and its editor state. */
function sharePercent(bp: number): number {
	return bp / 100;
}

/**
 * The Pots dialog (Decision #337, ruling M6; FBP UI3): the wallet's pots with their share of income,
 * balance and goal progress, under the wallet's Available and Earmarked; and, in place, the pot editor
 * (`finance.save_wallet_pot`: create, rename, re-weight, set a goal, archive an empty pot) and the
 * earmark (`finance.move_pot_funds`: set money aside, or release it to Available). An earmark moves no
 * money between accounts, so both commits are configuration commits: tier 3, one filled button a
 * footer. A pot's money stays in the wallet; every debit door refuses to spend it (`PF402`).
 */
function PotsDialog(
	props: WalletDialogData & {
		id: number;
		/** `new`: open on the editor for a new pot, the lane's + control. */
		start?: "new";
		position: Position;
		onChanged: (overview: WalletOverview | null) => void;
	},
): JSX.Element {
	const { overview } = props;
	const closing = useClosing(props.id);
	const canSave = overview.potActions.includes("save_pot");
	const screen = useSignal<PotScreen>(
		props.start === "new" && canSave ? { step: "edit", potId: null } : { step: "list" },
	);
	const saving = useSignal(false);
	const notice = useSignal<string | null>(null);
	const failure = useSignal<string | null>(null);
	const problems = useSignal<Problems<"name" | "share" | "goal" | "amount">>({});
	const formRef = useRef<HTMLDivElement>(null);
	const pots = overview.personal?.pots ?? [];
	const canMove = overview.potActions.includes("move_pot");
	const currencies = overview.currencies.map((c) => c.currency);
	const ownCurrency = heldIn(overview.available).currency;

	// The editor's and the earmark's fields, reset each time a screen opens.
	const name = useSignal("");
	const purpose = useSignal<PotPurpose>(pots.some((p) => p.purpose === "tax") ? "savings" : "tax");
	const share = useSignal<number | null>(null);
	const goal = useSignal<number | null>(null);
	const currency = useSignal(ownCurrency);
	const direction = useSignal<PotMovementDirection>("in");
	const amount = useSignal<number | null>(null);

	const target = {
		scope: overview.ref.scope,
		contextId: overview.ref.id,
		display: props.query.display ?? undefined,
	};
	const potOf = (id: string | null) => pots.find((p) => p.id === id) ?? null;

	const go = (next: PotScreen) => {
		failure.value = null;
		problems.value = {};
		if (next.step === "edit") {
			const pot = potOf(next.potId);
			name.value = pot?.name ?? "";
			purpose.value = pot?.purpose ?? (pots.some((p) => p.purpose === "tax") ? "savings" : "tax");
			share.value = pot ? sharePercent(pot.autoAllocateBp) : null;
			goal.value = pot?.goal
				? toMajorUnits(heldIn(pot.goal).minor, heldIn(pot.goal).currency)
				: null;
			currency.value = pot ? heldIn(pot.balance).currency : ownCurrency;
		}
		if (next.step === "move") {
			direction.value = "in";
			amount.value = null;
		}
		if (next.step !== "list") notice.value = null;
		screen.value = next;
		setTimeout(() => formRef.current?.querySelector<HTMLElement>("input, button")?.focus(), 0);
	};

	const finish = (res: Outcome, fallback: string) => {
		saving.value = false;
		if (res.ok) {
			notice.value = res.data?.result?.message ?? res.message ?? fallback;
			props.onChanged(res.data?.result?.overview ?? null);
			go({ step: "list" });
			return;
		}
		failure.value = walletRefusalSentence(
			res,
			businessRefusalContext([overview.ref]),
			"That didn't save. Nothing has changed.",
		);
	};

	const savePot = async (archive = false) => {
		const current = screen.peek();
		if (current.step !== "edit") return;
		const pot = potOf(current.potId);
		const found: Problems<"name" | "share" | "goal"> = {};
		if (!name.value.trim()) found.name = "Name the pot.";
		if (share.value !== null && (share.value < 0 || share.value > 100)) {
			found.share = "Enter a share from 0 to 100%.";
		}
		const goalMinor = goal.value === null ? null : toMinorUnits(goal.value, currency.value) ?? 0;
		if (goalMinor !== null && goalMinor <= 0) {
			found.goal = "Enter a goal above zero, or leave it empty.";
		}
		problems.value = found;
		if (!archive && refuse(found, formRef.current)) return;
		saving.value = true;
		failure.value = null;
		const res: Outcome = await WalletService.savePot({
			...target,
			currency: currency.value,
			potId: pot?.id ?? null,
			purpose: purpose.value,
			name: (name.value.trim() || pot?.name || "Pot").slice(0, 120),
			autoAllocateBp: share.value === null ? null : Math.round(share.value * 100),
			goalMinor: goalMinor !== null && goalMinor > 0 ? goalMinor : null,
			archive: archive || undefined,
		});
		finish(res, archive ? "Pot archived." : "Pot saved.");
	};

	const movePot = async () => {
		const current = screen.peek();
		if (current.step !== "move") return;
		const pot = potOf(current.potId);
		if (!pot) return;
		const held = heldIn(pot.balance).currency;
		const minor = toMinorUnits(amount.value, held) ?? 0;
		const found: Problems<"amount"> = minor > 0 ? {} : { amount: "Enter an amount." };
		problems.value = found;
		if (refuse(found, formRef.current)) return;
		saving.value = true;
		failure.value = null;
		const res: Outcome = await WalletService.movePot({
			...target,
			potId: pot.id,
			direction: direction.value,
			amountMinor: minor,
			currency: held,
		});
		finish(res, "Moved.");
	};

	const view = screen.value;
	const editing = view.step === "edit" ? potOf(view.potId) : null;
	const moving = view.step === "move" ? potOf(view.potId) : null;
	const title = view.step === "edit"
		? (editing ? "Edit pot" : "New pot")
		: view.step === "move"
		? "Move money"
		: "Pots";

	const footer = view.step === "list"
		? (
			<>
				{canSave && (
					<Button
						variant="outlined"
						severity="neutral"
						label="New pot"
						onClick={() => go({ step: "edit", potId: null })}
					/>
				)}
				<Button variant="filled" label="Done" onClick={closing.close} />
			</>
		)
		: (
			<>
				<Button
					variant="text"
					label="Back"
					disabled={saving.value}
					onClick={() => go({ step: "list" })}
				/>
				<Button
					variant="filled"
					label={view.step === "move" ? "Move" : "Save"}
					loading={saving.value}
					disabled={saving.value}
					onClick={() => void (view.step === "move" ? movePot() : savePot())}
				/>
			</>
		);

	const availableIn = (code: string) =>
		overview.currencies.find((c) => c.currency === code)?.available ?? overview.available;

	return (
		<Frame
			id={props.id}
			title={title}
			position={props.position}
			closing={closing}
			focusRef={formRef}
			footer={footer}
		>
			<div class="wlt-form wlt-pots" ref={formRef}>
				{view.step === "list" && (
					<>
						<MetaLine
							class="wlt-pots__summary"
							items={[
								{
									text: `Available ${overview.available.display}`,
									tabular: true,
									node: (
										<>
											Available <MoneyView value={overview.available} size="micro" hideOrigin />
										</>
									),
								},
								{
									text: `Earmarked ${overview.earmarked.display}`,
									tabular: true,
									node: (
										<>
											Earmarked <MoneyView value={overview.earmarked} size="micro" hideOrigin />
										</>
									),
								},
							]}
						/>
						{notice.value && <p class="wlt-dlg__lead" role="status">{notice.value}</p>}
						{pots.length > 0
							? (
								<ul class="wlt-pots__list">
									{pots.map((pot) => {
										const percent = potGoalPercent(pot);
										const shareText = sharePercent(pot.autoAllocateBp).toLocaleString("en-GB");
										return (
											<li key={pot.id} class="wlt-pot">
												<div class="wlt-pot__head">
													<span class="wlt-pot__name">{pot.name}</span>
													<MoneyView
														value={pot.balance}
														size="body"
														hideOrigin
														class="wlt-pot__amount"
													/>
												</div>
												<MetaLine
													size="xs"
													items={[
														purposeLabel(pot.purpose),
														pot.autoAllocateBp > 0 && {
															text: `Sets aside ${shareText}% of income`,
															tabular: true,
														},
														percent !== null && pot.goal && {
															text: `${percent}% of ${pot.goal.display}`,
															tabular: true,
															node: (
																<>
																	{percent}% of{" "}
																	<MoneyView value={pot.goal} size="micro" hideOrigin hideNote />
																</>
															),
														},
													]}
												/>
												{percent !== null && (
													<ProgressBar
														value={percent}
														aria-label={`${pot.name}: ${percent}% of its goal`}
														class="wlt-pot__progress"
													/>
												)}
												{
													/* A promotion's budget moves only as its clicks are charged; stopping the
													    promotion is what releases it, so the row has nothing to press. */
												}
												{(canMove || canSave) && pot.purpose !== "promotion" && (
													<div class="wlt-pot__actions">
														{canMove && (
															<Button
																variant="text"
																severity="secondary"
																size="sm"
																label="Move money"
																aria-label={`Move money: ${pot.name}`}
																onClick={() => go({ step: "move", potId: pot.id })}
															/>
														)}
														{canSave && (
															<Button
																variant="text"
																severity="secondary"
																size="sm"
																label="Edit"
																aria-label={`Edit ${pot.name}`}
																onClick={() => go({ step: "edit", potId: pot.id })}
															/>
														)}
													</div>
												)}
											</li>
										);
									})}
								</ul>
							)
							: (
								<p class="wlt-dlg__lead">
									A pot sets part of this wallet aside for tax or a goal, and can take a share of
									each payment as it clears. The money stays here; you spend it once you move it
									out.
								</p>
							)}
					</>
				)}

				{view.step === "edit" && (
					<>
						<FormControl
							label="Name"
							error={problems.value.name}
							status={problems.value.name ? "invalid" : "default"}
						>
							{({ id, describedBy, status }) => (
								<InputText
									id={id}
									aria-describedby={describedBy}
									status={status}
									value={name.value}
									maxLength={120}
									fluid
									onValueChange={(v) => {
										name.value = v;
									}}
								/>
							)}
						</FormControl>
						<FormControl label="For">
							{({ id }) => (
								<SelectButton
									id={id}
									options={[...POT_PURPOSES]}
									value={purpose.value}
									onValueChange={(v) => {
										if (typeof v === "string") purpose.value = v as PotPurpose;
									}}
								/>
							)}
						</FormControl>
						{!editing && currencies.length > 1 && (
							<FormControl label="Wallet">
								{({ id }) => (
									<SelectButton
										id={id}
										options={currencies.map((code) => ({ label: code, value: code }))}
										value={currency.value}
										onValueChange={(v) => {
											if (typeof v === "string") currency.value = v;
										}}
									/>
								)}
							</FormControl>
						)}
						<FormControl
							label="Share of each payment (%)"
							hint="Set aside automatically as income clears. Leave empty to keep the pot's share."
							hintMode="popover"
							error={problems.value.share}
							status={problems.value.share ? "invalid" : "default"}
						>
							{({ id, describedBy, status }) => (
								<NumberInput
									id={id}
									aria-describedby={describedBy}
									status={status}
									value={share.value}
									min={0}
									max={100}
									maxFractionDigits={2}
									suffix="%"
									hideSteppers
									fluid
									onValueChange={(v) => {
										share.value = v;
									}}
								/>
							)}
						</FormControl>
						<FormControl
							label={`Goal (${currency.value})`}
							hint="Optional: what the pot is saving towards."
							hintMode="popover"
							error={problems.value.goal}
							status={problems.value.goal ? "invalid" : "default"}
						>
							{({ id, describedBy, status }) => (
								<NumberInput
									id={id}
									aria-describedby={describedBy}
									status={status}
									value={goal.value}
									{...MONEY_FIELD}
									{...moneyDigits(currency.value)}
									fluid
									onValueChange={(v) => {
										goal.value = v;
									}}
								/>
							)}
						</FormControl>
						{editing && heldIn(editing.balance).minor === 0 && (
							<Button
								variant="text"
								severity="secondary"
								size="sm"
								label="Archive this pot"
								disabled={saving.value}
								class="wlt-pots__archive"
								onClick={() => void savePot(true)}
							/>
						)}
						{editing && heldIn(editing.balance).minor > 0 && (
							<p class="wlt-pots__hint">Move its money out to archive this pot.</p>
						)}
					</>
				)}

				{view.step === "move" && moving && (
					<>
						<MetaLine
							items={[
								moving.name,
								{
									text: `In the pot ${moving.balance.display}`,
									tabular: true,
									node: (
										<>
											In the pot <MoneyView value={moving.balance} size="micro" hideOrigin />
										</>
									),
								},
								{
									text: `Available ${availableIn(heldIn(moving.balance).currency).display}`,
									tabular: true,
									node: (
										<>
											Available{" "}
											<MoneyView
												value={availableIn(heldIn(moving.balance).currency)}
												size="micro"
												hideOrigin
											/>
										</>
									),
								},
							]}
						/>
						<p class="wlt-dlg__lead">
							Setting money aside keeps it in this wallet but out of Available until you release it.
							Nothing leaves the wallet.
						</p>
						<FormControl label="Direction">
							{({ id }) => (
								<SelectButton
									id={id}
									options={[...POT_DIRECTIONS]}
									value={direction.value}
									onValueChange={(v) => {
										if (v === "in" || v === "out") direction.value = v;
									}}
								/>
							)}
						</FormControl>
						<FormControl
							label={`Amount (${heldIn(moving.balance).currency})`}
							error={problems.value.amount}
							status={problems.value.amount ? "invalid" : "default"}
						>
							{({ id, describedBy, status }) => (
								<NumberInput
									id={id}
									aria-describedby={describedBy}
									status={status}
									value={amount.value}
									{...MONEY_FIELD}
									{...moneyDigits(heldIn(moving.balance).currency)}
									fluid
									onValueChange={(v) => {
										amount.value = v;
									}}
								/>
							)}
						</FormControl>
					</>
				)}

				{failure.value && <Alert severity="danger">{failure.value}</Alert>}
			</div>
		</Frame>
	);
}
// #endregion

/**
 * Renders whichever wallet dialog is open, as a bottom sheet on a phone — and, once on load, finishes
 * a card step a bank's redirect interrupted: Stripe returns to the page that was in view (its `?w=`
 * and every other param intact) with its own `setup_intent`/`payment_intent` + `redirect_status`
 * params, which are stripped at once, leaving every other param where it was.
 */
export function WalletDialogs(props: WalletDialogsProps): JSX.Element | null {
	const open = walletDialog.value;
	const position: Position = useIsMobile() ? "bottom" : "center";
	const latest = useRef(props);
	latest.current = props;

	useEffect(() => {
		const url = new URL(globalThis.location.href);
		const back = stripeReturnOf(url.searchParams);
		if (!back) return;
		history.replaceState(history.state, "", withoutStripeReturn(url));
		void settleStripeReturn(back, latest.current);
	}, []);

	if (!open) return null;
	switch (open.kind) {
		case "lock": {
			const lock = props.overview.locks.find((l) => l.code === open.code);
			return lock
				? (
					<LockedDialog
						key={open.id}
						id={open.id}
						position={position}
						locked={{
							title: LOCK_TITLE[lock.code],
							reason: lock.reason,
							mark: lockMark(lock.code),
						}}
					/>
				)
				: null;
		}
		case "rule": {
			const rule = props.rules?.find((r) => r.id === open.ruleId);
			return rule && props.overview.recurringActions.includes(open.action)
				? (
					<RuleDialog
						key={open.id}
						{...props}
						id={open.id}
						action={open.action}
						rule={rule}
						position={position}
					/>
				)
				: null;
		}
		case "pots":
			return props.overview.personal
				? (
					<PotsDialog
						key={open.id}
						{...props}
						id={open.id}
						start={open.start}
						position={position}
					/>
				)
				: null;
		case "line":
			return <LineDialog key={open.id} id={open.id} line={open.line} position={position} />;
		case "expand":
			return (
				<ExpandLedgerDialog key={open.id} id={open.id} lines={open.lines} position={position} />
			);
		case "approval": {
			const approval = props.approvals.find((a) => a.id === open.approvalId && a.decidable);
			return approval
				? (
					<ApprovalDialog
						key={open.id}
						id={open.id}
						approval={approval}
						overview={props.overview}
						query={props.query}
						position={position}
						onChanged={props.onChanged}
					/>
				)
				: null;
		}
		case "action": {
			// The Income Smoother has no engine yet (Decision #337, ruling M6): its enrolment only ever
			// opens the lock's sentence, never a form that saves.
			if (open.action === "enrol_smoother") {
				const lock = props.overview.locks.find((l) => l.code === "smoother_planned");
				const item = props.resolve(open.action);
				return (
					<LockedDialog
						key={open.id}
						id={open.id}
						position={position}
						locked={{
							title: LOCK_TITLE.smoother_planned,
							reason: lock?.reason ?? item.reason,
							mark: lockMark("smoother_planned"),
						}}
					/>
				);
			}
			const item = props.resolve(open.action);
			if (item.locked) {
				return (
					<LockedDialog
						key={open.id}
						id={open.id}
						position={position}
						locked={{
							title: item.label,
							reason: item.reason,
							mark: <ActionIcon action={item.action} size="md" />,
							fixHref: item.fixHref,
							fixLabel: item.fixLabel,
						}}
					/>
				);
			}
			if (open.action === "add_method") {
				return (
					<AddCardDialog
						key={open.id}
						{...props}
						id={open.id}
						position={position}
						notice={open.notice}
					/>
				);
			}
			return MOVEMENTS.has(open.action)
				? (
					<MoveDialog
						key={open.id}
						{...props}
						id={open.id}
						action={open.action}
						stageId={open.stageId}
						position={position}
					/>
				)
				: (
					<ConfigDialog
						key={open.id}
						{...props}
						id={open.id}
						action={open.action}
						position={position}
					/>
				);
		}
	}
}
