import type { JSX } from "preact";
import { type Signal, useSignal, useSignalEffect } from "@preact/signals";
import { useRef } from "preact/hooks";
import type {
	CardPaymentHandoff,
	FundingCharge,
	StageFundingQuote,
} from "@projective/types/finance";
import {
	type LegalAcceptanceRequired,
	type LegalCommitStamp,
	readLegalAcceptanceRequired,
} from "@projective/types/legal";
import { MoneyView } from "@projective/ui/display/money";
import { Alert, Dialog } from "@projective/ui/feedback";
import { Button, SelectButton } from "@projective/ui/fields";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import { CommitAcceptanceDialog } from "@features/legal/components/CommitAcceptanceDialog.tsx";
import { WalletService } from "@features/wallet/core/WalletService.ts";
import { newAttemptKey } from "@features/wallet/core/wallet-state.ts";
import { AUTO_APPROVE_NOTE } from "@web/utils/escrow-copy.ts";
import { PaymentsService } from "../core/PaymentsService.ts";
import {
	stageFundingPlan,
	type StageFundMethod,
	stageLockSentence,
} from "../core/stage-funding.ts";
import { rateMoved } from "../core/funding-charge.ts";
import { FundingConversion } from "./FundingConversion.tsx";
import { ServiceFeeLine } from "./ServiceFeeLine.tsx";
import { StripeElementPanel } from "./StripeElementPanel.tsx";
import "../styles/stage-fund.css";

/**
 * FundStageDialog — the client funds a whole stage from the board (Decision #197): every ticket in it
 * nobody has paid for, claimed or not, from the paying wallet when it covers the stage, or by card.
 *
 * The figure is the server's quote (`GET /api/finance/escrow/quote`), never computed here: the whole of
 * what the client pays, with their service fee broken out under it (Decision #764). A stage below the
 * smallest card payment says what the card is charged and that the rest stays in the wallet; one holding a
 * ticket priced below the lowest price work can be funded at says so and offers no method. The wallet
 * path is the `/wallet` fund action (`projects.fund_stage`); the card path is the escrow intent
 * (`POST /api/finance/escrow/intent`) confirmed in Stripe's Payment Element, and the stage is funded
 * only when the signed webhook settles it — the dialog waits for that and says what happened. When the
 * payer's billing currency differs (Decision #436), the figure is the quote's charge in it, with what
 * the stage is listed at, the rate and the margin beneath. That figure is a preview until the press
 * locks its quote at exactly it (Decision #730); a rate that moved in between is refused, re-read and
 * restated for a second press.
 */
export interface FundStageDialogProps {
	visible: Signal<boolean>;
	/** The project's `prj-…` slug. */
	project: string;
	/** The stage's `stg-…` slug or row id. */
	stage: string;
	/** After money moved (funded, settling, or left in the wallet) — the host re-reads its board. */
	onFunded: () => void;
}

type Step = "loading" | "choose" | "sending" | "card" | "settling" | "done" | "error";

const METHOD_OPTIONS: { label: string; value: StageFundMethod }[] = [
	{ label: "From wallet", value: "wallet" },
	{ label: "By card", value: "card" },
];

export function FundStageDialog(props: FundStageDialogProps): JSX.Element {
	const mask = useMaskFigures();
	const step = useSignal<Step>("loading");
	const quote = useSignal<StageFundingQuote | null>(null);
	const funding = useSignal<FundingCharge | null>(null);
	/** Why the stage can't be funded at its prices, in the server's words. */
	const belowMinimum = useSignal<string | null>(null);
	const method = useSignal<StageFundMethod>("wallet");
	const handoff = useSignal<CardPaymentHandoff | null>(null);
	const message = useSignal<string | null>(null);
	/** A moved rate, restated above the new figure until the next press. */
	const notice = useSignal<string | null>(null);
	const escrowAsk = useSignal<LegalAcceptanceRequired | null>(null);
	const attempt = useRef("");

	const planOf = (q: StageFundingQuote) => stageFundingPlan(q, funding.value, belowMinimum.value);

	const load = async (payIn: string | null = null) => {
		step.value = "loading";
		message.value = null;
		notice.value = null;
		const res = await PaymentsService.stageFundingQuote(props.project, props.stage, payIn);
		if (!res.ok || !res.data) {
			quote.value = null;
			funding.value = null;
			belowMinimum.value = null;
			message.value = res.message ?? "We couldn't read this stage's funding just now.";
			step.value = "error";
			return;
		}
		quote.value = res.data.quote;
		funding.value = res.data.funding ?? null;
		belowMinimum.value = res.data.belowMinimum ?? null;
		method.value = planOf(res.data.quote).methods[0] ?? "card";
		attempt.current = newAttemptKey();
		step.value = "choose";
	};

	useSignalEffect(() => {
		if (props.visible.value) void load();
	});

	const settle = async (paymentId: string) => {
		step.value = "settling";
		const { outcome, reason } = await PaymentsService.waitForLock(paymentId);
		message.value = stageLockSentence(outcome, reason);
		step.value = outcome === "locked" || outcome === "timeout" ? "done" : "error";
		if (outcome !== "declined") props.onFunded();
	};

	// A payer's first funding is asked for the Escrow Terms (LG3): the dialog's Accept commits again
	// carrying the version it showed, by the same route.
	const asked = (details: unknown): boolean => {
		const ask = readLegalAcceptanceRequired(details);
		if (!ask) return false;
		escrowAsk.value = ask;
		step.value = "choose";
		return true;
	};

	/** The figure moved: read it again in the same currency and method, and say so above it. */
	const restate = async (text: string | undefined) => {
		const keep = method.value;
		await load(funding.value?.payIn.selected ?? null);
		if (step.value !== "choose" || !quote.value) return;
		if (planOf(quote.value).methods.includes(keep)) method.value = keep;
		notice.value = text ?? "The exchange rate moved. Review the new figure, then press again.";
	};

	const commit = async (q: StageFundingQuote, legalAcceptance?: LegalCommitStamp) => {
		step.value = "sending";
		message.value = null;
		notice.value = null;
		const charge = funding.value?.charge ?? null;
		// The converted figure the payer was shown: the press locks its quote at exactly this.
		const confirmed = charge?.quote ? { minor: charge.minor, currency: charge.currency } : null;
		if (method.value === "wallet") {
			const res = await WalletService.fundEscrow({
				scope: q.payer.scope,
				contextId: q.payer.scope === "business" ? q.payer.id : "",
				stageId: q.stageId,
				amountMinor: q.amountMinor,
				currency: q.currency,
				expectedCharge: confirmed,
				legalAcceptance,
			});
			if (!res.ok && asked(res.details)) return;
			if (!res.ok && rateMoved(res.details)) return await restate(res.message);
			if (!res.ok) {
				message.value = res.message ?? "The stage couldn't be funded.";
				step.value = "error";
				return;
			}
			message.value = res.data?.result.message ?? stageLockSentence("locked");
			step.value = "done";
			props.onFunded();
			return;
		}
		const res = await PaymentsService.escrowLockIntent({
			projectId: q.projectId,
			stageId: q.stageId,
			expectedAmountMinor: q.amountMinor,
			currency: q.currency,
			expectedCharge: confirmed,
			idempotencyKey: attempt.current,
			legalAcceptance,
		});
		if (!res.ok && asked(res.details)) return;
		if (!res.ok && rateMoved(res.details)) return await restate(res.message);
		if (!res.ok || !res.data) {
			message.value = res.message ?? "The card payment couldn't be started.";
			step.value = "error";
			return;
		}
		if (res.data.confirmation === "none") {
			void settle(res.data.paymentId);
			return;
		}
		handoff.value = res.data;
		step.value = "card";
	};

	const close = () => {
		props.visible.value = false;
	};

	const q = quote.value;
	const plan = q ? planOf(q) : null;
	const canCommit = !!q && !!plan && plan.blocked === null &&
		(step.value === "choose" || step.value === "error");

	const footer = step.value === "done"
		? <Button variant="filled" label="Done" onClick={close} />
		: (
			<>
				<Button
					variant="text"
					label="Cancel"
					disabled={step.value === "sending" || step.value === "settling"}
					onClick={close}
				/>
				{step.value !== "card" && step.value !== "settling" && q && plan && plan.blocked === null &&
					(
						<Button
							variant="filled"
							severity="accent"
							rounded
							label={step.value === "error"
								? "Try again"
								: method.value === "wallet"
								? `Fund ${mask(plan.amountLabel)}`
								: "Continue to payment"}
							loading={step.value === "sending"}
							disabled={!canCommit}
							onClick={() => void commit(q)}
						/>
					)}
			</>
		);

	return (
		<Dialog
			visible={props.visible}
			header="Fund stage"
			footer={<div class="sfd__foot">{footer}</div>}
			width="var(--overlay-w-sm)"
			class="sfd-dialog"
		>
			<div class="sfd">
				{step.value === "loading" && (
					<p class="sfd__lead" role="status">Reading what this stage needs…</p>
				)}

				{q && plan &&
					(step.value === "choose" || step.value === "sending" || step.value === "error") && (
					<>
						<p class="sfd__name">{q.stageName}</p>
						<p class="sfd__amount">
							<MoneyView value={plan.amount} exact size="figure" />
						</p>
						<ServiceFeeLine fee={plan.serviceFee} note={plan.serviceFeeNote} />
						{notice.value && <Alert severity="warning">{mask(notice.value)}</Alert>}
						{funding.value && (
							<FundingConversion
								funding={funding.value}
								disabled={step.value === "sending"}
								onPayIn={(currency) => void load(currency)}
							/>
						)}
						<p class="sfd__meta">{plan.ticketsLine}</p>
						{plan.blocked ? <Alert severity="warning">{mask(plan.blocked)}</Alert> : (
							<>
								{plan.methods.length > 1 && (
									<SelectButton
										options={METHOD_OPTIONS}
										value={method.value}
										onValueChange={(v) => {
											method.value = v as StageFundMethod;
										}}
									/>
								)}
								<p class="sfd__meta">
									{method.value === "wallet"
										? (
											<>
												{plan.walletName} ·{" "}
												<MoneyView value={plan.walletAvailable} exact size="body" /> available
											</>
										)
										: `Charged to a card you enter next, then held from ${
											q.payer.scope === "business" ? "the business wallet" : "your wallet"
										}.`}
								</p>
								{method.value === "card" && plan.cardLine && (
									<p class="sfd__meta">{mask(plan.cardLine)}</p>
								)}
								<p class="sfd__note">
									Held in escrow and released when you approve the work. {AUTO_APPROVE_NOTE}{" "}
									Unclaimed tickets are paid to whoever claims them.
								</p>
							</>
						)}
					</>
				)}

				{step.value === "error" && message.value && (
					<Alert severity="danger">{mask(message.value)}</Alert>
				)}

				{step.value === "card" && handoff.value && plan && (
					<>
						<p class="sfd__amount">
							<MoneyView value={handoff.value.amount} exact size="figure" />
						</p>
						{plan.cardLine && <p class="sfd__meta">{mask(plan.cardLine)}</p>}
						<StripeElementPanel
							mode="payment"
							clientSecret={handoff.value.clientSecret}
							publishableKey={handoff.value.publishableKey}
							amount={handoff.value.amount}
							submitLabel={`Pay ${mask(handoff.value.amount.display)}`}
							onOutcome={(result) => {
								if (result.ok && handoff.value) void settle(handoff.value.paymentId);
							}}
						/>
					</>
				)}

				{step.value === "settling" && (
					<p class="sfd__lead" role="status" aria-live="polite">
						Confirming the payment with your bank…
					</p>
				)}

				{step.value === "done" && <p class="sfd__lead" role="status">{message.value}</p>}
			</div>
			<CommitAcceptanceDialog
				request={escrowAsk}
				onAccept={(stamp) => {
					if (quote.value) void commit(quote.value, stamp);
				}}
			/>
		</Dialog>
	);
}
