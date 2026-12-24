import type { JSX } from "preact";
import { type Signal, useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { Button } from "@projective/ui/fields";
import { Alert, Dialog } from "@projective/ui/feedback";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import {
	type CardPaymentHandoff,
	formatMoney,
	type FundingCharge,
	type PaidRevisionFundingMethod,
} from "@projective/types/finance";
import { buyerTotalFor } from "@projective/types/finance/fee";
import {
	type LegalAcceptanceRequired,
	type LegalCommitStamp,
	readLegalAcceptanceRequired,
} from "@projective/types/legal";
import { CommitAcceptanceDialog } from "@features/legal/components/CommitAcceptanceDialog.tsx";
import { FundingConversion } from "@features/payments/components/FundingConversion.tsx";
import { ServiceFeeLine } from "@features/payments/components/ServiceFeeLine.tsx";
import { fundingMethods, rateMoved } from "@features/payments/core/funding-charge.ts";
import { cardMinimumLine } from "@features/payments/core/service-fee.ts";
import { StripeElementPanel } from "@features/payments/components/StripeElementPanel.tsx";
import { PaymentsService } from "@features/payments/core/PaymentsService.ts";
import { AUTO_APPROVE_NOTE } from "@web/utils/escrow-copy.ts";
import type { PaidRevisionRaised } from "../types/projects-types.ts";
import { SettlementService } from "../core/SettlementService.ts";

/**
 * PaidRevisionPayDialog — how the client pays for a raised paid revision round (Decision #199):
 * **Pay from wallet** holds the round's escrow from the Available balance at once, offered only when
 * the quote's `walletCovers` says that balance covers the charge (O·WP6, L-20; else **Pay by card**
 * is the primary), **Pay by card** mounts the Payment Element and waits for the signed webhook to
 * hold it, and **Add to basket** hands the round to Buy Now as a `paid_revision` line (Decision
 * #167). The work goes back to the freelancer only once the escrow is held, so the dialog reports
 * success only after that. Every figure is the whole of what the client pays, the round's price and the
 * service fee on it, with the fee broken out beneath (Decision #764); a round below the smallest card
 * payment says what a card is charged instead. When the payer's billing currency differs (Decision #436), it reads the
 * round's charge in it on open, with what the round is listed at, the rate and the margin beneath;
 * the press locks its quote at exactly that figure (Decision #730), and a rate that moved in between
 * is refused, re-read and restated for a second press.
 */
export interface PaidRevisionPayDialogProps {
	/** Visibility, owned by the caller (the shared overlay contract is signal-first). */
	open: Signal<boolean>;
	/** The raised round; `null` while none is being paid for. */
	round: PaidRevisionRaised | null;
	projectId: string;
	stageId: string | null;
	submissionId: string | null;
	onClose: () => void;
	/** The round's escrow is held and the work is back with the freelancer. */
	onFunded: (message: string) => void;
	/** Pay through the basket instead. */
	onAddToBasket: () => void;
}

type Step = "choose" | "starting" | "card" | "settling" | "waiting";

function attemptKey(): string {
	return `rev-${crypto.randomUUID()}`;
}

export function PaidRevisionPayDialog(props: PaidRevisionPayDialogProps): JSX.Element {
	const { open, round, projectId, stageId, submissionId, onClose, onFunded, onAddToBasket } = props;
	const mask = useMaskFigures();
	const step = useSignal<Step>("choose");
	const method = useSignal<PaidRevisionFundingMethod | null>(null);
	const handoff = useSignal<CardPaymentHandoff | null>(null);
	const error = useSignal<string | null>(null);
	const key = useSignal(attemptKey());
	const funding = useSignal<FundingCharge | null>(null);
	const reading = useSignal(false);
	const escrowAsk = useSignal<LegalAcceptanceRequired | null>(null);

	async function readCharge(payIn: string | null = null): Promise<void> {
		if (!round || !stageId || !submissionId) return;
		reading.value = true;
		const res = await SettlementService.paidRevisionQuote(
			projectId,
			stageId,
			submissionId,
			round.revisionId,
			payIn,
		);
		reading.value = false;
		funding.value = res.ok && res.data ? res.data.funding : null;
	}

	useEffect(() => {
		if (!open.value) return;
		step.value = "choose";
		method.value = null;
		handoff.value = null;
		error.value = null;
		funding.value = null;
		key.value = attemptKey();
		void readCharge();
	}, [open.value, round?.revisionId]);

	const charge = funding.value?.charge ?? null;
	/** The round's whole hold: the server's, or the fee engine's own sum while that read is out. */
	const holdMinor = funding.value?.listed.minor ??
		(round ? buyerTotalFor(round.priceMinor, round.currency) : 0);
	const price = mask(
		charge?.display ?? (round ? formatMoney(holdMinor, round.currency) : ""),
	);
	const cardLine = funding.value ? cardMinimumLine(funding.value) : null;
	const held = mask(funding.value?.listed.display ?? price);
	const busy = step.value === "starting" || step.value === "settling" || reading.value;

	/** A payer's first funding is asked for the Escrow Terms (LG3); Accept pays again carrying them. */
	async function pay(
		chosen: PaidRevisionFundingMethod,
		legalAcceptance?: LegalCommitStamp,
	): Promise<void> {
		if (!round || !stageId || !submissionId || busy) return;
		method.value = chosen;
		step.value = "starting";
		error.value = null;
		const res = await SettlementService.fundPaidRevision(projectId, stageId, submissionId, {
			revisionId: round.revisionId,
			method: chosen,
			expectedAmountMinor: holdMinor,
			currency: round.currency,
			expectedCharge: charge?.quote ? { minor: charge.minor, currency: charge.currency } : null,
			idempotencyKey: key.value,
			legalAcceptance,
		});
		const ask = res.ok ? null : readLegalAcceptanceRequired(res.details);
		if (ask) {
			step.value = "choose";
			escrowAsk.value = ask;
			return;
		}
		if (!res.ok && rateMoved(res.details)) {
			// A new figure is a new purchase: a fresh attempt key, and the dialog states it before the next press.
			step.value = "choose";
			key.value = attemptKey();
			await readCharge(funding.value?.payIn.selected ?? null);
			error.value = res.message ?? "The exchange rate moved. Review the new figure, then pay.";
			return;
		}
		if (!res.ok || !res.data) {
			step.value = "choose";
			error.value = res.message ?? "That payment didn't go through — nothing was charged.";
			return;
		}
		if (res.data.method === "wallet") {
			onFunded(res.message ?? "Revision paid for — the work is back with the freelancer.");
			return;
		}
		handoff.value = res.data.handoff;
		step.value = "card";
	}

	async function settle(paymentId: string): Promise<void> {
		step.value = "settling";
		const { outcome, reason } = await PaymentsService.waitForLock(paymentId);
		if (outcome === "locked") {
			onFunded("Revision paid for by card — the work is back with the freelancer.");
			return;
		}
		if (outcome !== "timeout") {
			step.value = "choose";
			handoff.value = null;
			key.value = attemptKey();
			const why = reason ? `: ${reason.replace(/\.$/, "")}` : "";
			error.value = outcome === "declined"
				? `The card payment didn't go through${why}. Nothing was charged.`
				: `The payment arrived but the revision couldn't be funded${why}. The money is in your wallet — pay from it to try again.`;
			return;
		}
		step.value = "waiting";
		error.value = null;
	}

	const card = step.value === "card" ? handoff.value : null;
	// The wallet only on the server's walletCovers (O·WP6, L-20); the primary is the first offered.
	const [primary, ...others] = fundingMethods(funding.value);
	const methodButton = (m: PaidRevisionFundingMethod, isPrimary: boolean) => {
		const shared = {
			label: m === "wallet" ? "Pay from wallet" : "Pay by card",
			disabled: busy,
			loading: step.value === "starting" && method.value === m,
			onClick: () => void pay(m),
		};
		return isPrimary
			? <Button key={m} {...shared} variant="filled" severity="accent" rounded />
			: <Button key={m} {...shared} variant="outlined" />;
	};
	const footer = step.value === "card" || step.value === "settling" || step.value === "waiting"
		? (
			<div class="subm-modal__actions">
				<Button
					label="Close"
					variant="text"
					severity="secondary"
					disabled={busy}
					onClick={onClose}
				/>
			</div>
		)
		: (
			<div class="subm-modal__actions">
				<Button
					label="Add to basket"
					variant="text"
					severity="secondary"
					disabled={busy}
					onClick={onAddToBasket}
				/>
				{others.map((m) => methodButton(m, false))}
				{methodButton(primary, true)}
			</div>
		);

	return (
		<Dialog
			visible={open}
			class="subm-modal"
			header={`Buy a revision · ${price}`}
			width="min(28rem, 100%)"
			closable={!busy}
			closeOnEscape={!busy}
			dismissableMask={!busy}
			onVisibleChange={(v) => !v && onClose()}
			footer={footer}
		>
			<p class="subm-modal__note">
				<strong>{held}</strong> is held in escrow and released when you approve the revised work.
				{" "}
				{AUTO_APPROVE_NOTE} Once it's held, the submission goes back to the freelancer.
			</p>
			{funding.value && (
				<ServiceFeeLine
					fee={funding.value.clientFee}
					note={funding.value.clientFeeNote}
					align="start"
				/>
			)}
			{cardLine && <p class="subm-modal__note">{mask(cardLine)}</p>}
			{funding.value && step.value === "choose"
				? (
					<FundingConversion
						funding={funding.value}
						align="start"
						disabled={busy}
						onPayIn={(currency) => void readCharge(currency)}
					/>
				)
				: null}
			{error.value ? <Alert severity="danger">{mask(error.value)}</Alert> : null}
			{card
				? (
					<StripeElementPanel
						mode="payment"
						clientSecret={card.clientSecret}
						publishableKey={card.publishableKey}
						amount={card.amount}
						submitLabel={`Pay ${mask(card.amount.display)}`}
						busy={busy}
						onOutcome={(outcome) => {
							if (outcome.ok) void settle(card.paymentId);
							else error.value = outcome.message;
						}}
					/>
				)
				: null}
			{step.value === "settling"
				? (
					<p class="subm-modal__note" role="status" aria-live="polite">
						Confirming the payment with your bank…
					</p>
				)
				: null}
			{step.value === "waiting"
				? (
					<p class="subm-modal__note" role="status" aria-live="polite">
						Your bank accepted the payment. Once it reaches your wallet, the revision opens and the
						freelancer is told. You can close this.
					</p>
				)
				: null}
			<CommitAcceptanceDialog
				request={escrowAsk}
				onAccept={(stamp) => {
					if (method.value) void pay(method.value, stamp);
				}}
			/>
		</Dialog>
	);
}
