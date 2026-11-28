import type { JSX } from "preact";
import { type Signal, useSignal, useSignalEffect } from "@preact/signals";
import { useRef } from "preact/hooks";
import "../styles/ledger-health.css";
import { Dialog, Message } from "@projective/ui/feedback";
import { Button, FormControl, MoneyInput, Textarea } from "@projective/ui/fields";
import { MetaLine, Tag } from "@projective/ui/display";
import { MoneyView } from "@projective/ui/display/money";
import { cardRefundEffect, type CardRefundQuote } from "@projective/types/finance";
import { CardRefundClient } from "../core/CardRefundClient.ts";
import {
	refundProblem,
	refundStatus,
	shortId,
	unledgeredProblem,
	walletLabel,
} from "../core/ledger-health.ts";

/**
 * CardRefundDialog — an operator refunds a card payment to the card it was charged on (FBP MR3;
 * Decision #464; DESIGN_SYSTEM §C.1). Opening it reads where the payment's refund stands
 * (`GET /api/finance/payments/:id/refund`): what Stripe received, what is refunded or asked already,
 * and what is left. The form defaults to the whole of what is left, asks for the reason recorded with
 * who asked, and says before the commit what the refund does to the wallet ("Takes £X back from
 * <wallet>; £Y would be a platform loss"). One tier-1 accent commit (`POST`), which records the
 * request, then asks Stripe: the wallet changes only when Stripe confirms it (the signed webhook). The
 * island decides nothing; the door refuses whatever it would not allow, and the refusal stays here.
 */
export interface CardRefundDialogProps {
	/** Visibility, owned by the caller (the overlay contract is signal-first). */
	open: Signal<boolean>;
	/** The payment's id or PaymentIntent the operator opened; null renders nothing to read. */
	payment: string | null;
	/** A refund was asked for: the caller closes the dialog and says so. */
	onRefunded: (message: string) => void;
}

function newKey(): string {
	return `card-refund-${crypto.randomUUID()}`;
}

export function CardRefundDialog(props: CardRefundDialogProps): JSX.Element {
	const { open, onRefunded } = props;
	const quote = useSignal<CardRefundQuote | null>(null);
	const loading = useSignal(false);
	const loadError = useSignal<string | null>(null);
	const amount = useSignal<number | null>(null);
	const reason = useSignal("");
	const key = useSignal(newKey());
	const busy = useSignal(false);
	const submitError = useSignal<string | null>(null);
	const fieldErrors = useSignal<Record<string, string>>({});
	const target = useRef(props.payment);
	target.current = props.payment;
	const request = useRef(0);
	const closeRef = useRef<HTMLDivElement>(null);

	async function load(): Promise<void> {
		const payment = target.current;
		const my = ++request.current;
		quote.value = null;
		loadError.value = null;
		if (!payment) return;
		loading.value = true;
		const res = await CardRefundClient.quote(payment);
		if (my !== request.current) return;
		loading.value = false;
		if (!res.ok || !res.data) {
			loadError.value = res.message ?? "This payment couldn't be read — please try again.";
			return;
		}
		quote.value = res.data;
		amount.value = res.data.refundableMinor > 0 ? res.data.refundableMinor : null;
	}

	useSignalEffect(() => {
		if (open.value) {
			reason.value = "";
			key.value = newKey();
			submitError.value = null;
			fieldErrors.value = {};
			void load();
		} else request.current++;
	});

	const q = quote.value;
	const problem = q ? refundProblem(q, amount.value, reason.value) : null;
	const effect = q && amount.value ? cardRefundEffect(q, amount.value) : null;

	async function commit(): Promise<void> {
		const current = quote.value;
		if (!current || problem || busy.value || amount.value === null) return;
		busy.value = true;
		submitError.value = null;
		fieldErrors.value = {};
		const res = await CardRefundClient.refund(current.paymentId, {
			amountMinor: amount.value,
			reason: reason.value.trim(),
			idempotencyKey: key.value,
		});
		busy.value = false;
		if (!res.ok) {
			fieldErrors.value = res.errors ?? {};
			submitError.value = res.message ?? "The refund couldn't be asked for — please try again.";
			return;
		}
		onRefunded(res.message ?? "Refund asked for.");
	}

	return (
		<Dialog
			visible={open}
			header="Refund to card"
			class="crf-dlg"
			width="34rem"
			initialFocusRef={closeRef}
			footer={
				<div ref={closeRef} class="crf-dlg__actions">
					<Button
						label="Close"
						severity="secondary"
						variant="text"
						onClick={() => (open.value = false)}
					/>
				</div>
			}
		>
			<div class="crf-dlg__body">
				{loading.value ? <p class="crf-dlg__meta" role="status">Reading the payment…</p> : null}
				{loadError.value
					? (
						<div class="crf-dlg__status">
							<Message severity="danger" variant="subtle" size="sm">{loadError.value}</Message>
							<Button
								label="Try again"
								severity="neutral"
								variant="outlined"
								size="sm"
								onClick={() => void load()}
							/>
						</div>
					)
					: null}

				{q
					? (
						<>
							<MetaLine
								items={[
									{ text: `Payment ${shortId(q.paymentId)}` },
									q.problem ? { text: unledgeredProblem(q.problem) } : null,
									{
										text: q.refundCase === "topup_return"
											? "Top-up return"
											: q.refundCase
											? "Awaiting reconciliation"
											: "Not refundable here",
									},
									q.succeededAt
										? { text: new Date(q.succeededAt).toLocaleString("en-GB"), tabular: true }
										: null,
								]}
							/>
							<dl class="crf-dlg__facts">
								<div class="crf-dlg__fact">
									<dt>Stripe received</dt>
									<dd>
										<MoneyView minor={q.receivedMinor} currency={q.currency} size="micro" exact />
									</dd>
								</div>
								<div class="crf-dlg__fact">
									<dt>Refunded or asked</dt>
									<dd>
										<MoneyView
											minor={q.refundedMinor + q.requestedMinor}
											currency={q.currency}
											size="micro"
											exact
										/>
									</dd>
								</div>
								<div class="crf-dlg__fact">
									<dt>Left to refund</dt>
									<dd>
										<MoneyView minor={q.refundableMinor} currency={q.currency} size="micro" exact />
									</dd>
								</div>
							</dl>

							{q.refunds.length > 0
								? (
									<ul class="crf-dlg__history" aria-label="Refunds of this payment">
										{q.refunds.map((r) => {
											const s = refundStatus(r.status);
											return (
												<li key={r.id} class="crf-dlg__refund">
													<Tag value={s.label} severity={s.tone} variant="subtle" rounded />
													<MoneyView
														minor={r.amountMinor}
														currency={r.currency}
														size="micro"
														exact
													/>
													<span class="crf-dlg__meta">
														{[
															r.origin === "stripe"
																? "made at Stripe"
																: r.requestedByUsername
																? `by @${r.requestedByUsername}`
																: "by an operator",
															new Date(r.requestedAt).toLocaleString("en-GB"),
															r.reason,
															r.failureReason,
														].filter(Boolean).join(" · ")}
													</span>
												</li>
											);
										})}
									</ul>
								)
								: null}

							{q.refundCase && !q.chargebackOpen && q.refundableMinor > 0
								? (
									<section class="crf-dlg__form" aria-label="The refund">
										<FormControl
											label={`Amount (${q.currency})`}
											error={fieldErrors.value.amountMinor}
											status={fieldErrors.value.amountMinor ? "invalid" : "default"}
										>
											{({ id, describedBy, status }) => (
												<MoneyInput
													id={id}
													aria-describedby={describedBy}
													status={status}
													value={amount.value}
													currency={q.currency}
													min={1}
													max={q.refundableMinor}
													disabled={busy.value}
													onValueChange={(v) => {
														amount.value = v;
														key.value = newKey();
													}}
												/>
											)}
										</FormControl>
										<FormControl
											label="Reason"
											error={fieldErrors.value.reason}
											status={fieldErrors.value.reason ? "invalid" : "default"}
										>
											{({ id, describedBy, status }) => (
												<Textarea
													id={id}
													aria-describedby={describedBy}
													status={status}
													value={reason}
													rows={3}
													maxLength={500}
													disabled={busy.value}
													placeholder="What support agreed, or why this payment can't be ledgered."
												/>
											)}
										</FormControl>

										{effect
											? (
												<p class="crf-dlg__effect" aria-live="polite">
													{q.ledgered
														? (
															<>
																Takes{" "}
																<MoneyView
																	minor={effect.takesMinor}
																	currency={q.wallet.currency}
																	size="micro"
																	exact
																/>{" "}
																back from {walletLabel(q.wallet)}; {effect.lossMinor > 0
																	? (
																		<>
																			<MoneyView
																				minor={effect.lossMinor}
																				currency={q.wallet.currency}
																				size="micro"
																				exact
																			/>{" "}
																			would be a platform loss.
																		</>
																	)
																	: "nothing would be a platform loss."}
															</>
														)
														: "Takes nothing back from any wallet: the ledger never credited this payment, so nothing is debited and nothing is lost."}
												</p>
											)
											: null}
										<p class="crf-dlg__meta">
											The money goes back to the card it was paid with. The wallet changes only when
											Stripe confirms the refund.
										</p>

										<div class="crf-dlg__actions">
											{problem ? <p class="crf-dlg__meta" id="crf-problem">{problem}</p> : null}
											<Button
												label="Refund to card"
												severity="accent"
												rounded
												loading={busy.value}
												disabled={!!problem}
												aria-describedby={problem ? "crf-problem" : undefined}
												onClick={() => void commit()}
											/>
										</div>
									</section>
								)
								: <p class="crf-dlg__meta">{refundProblem(q, null, "")}</p>}

							{submitError.value
								? (
									<Message
										severity="danger"
										variant="subtle"
										size="sm"
										closable
										onClose={() => (submitError.value = null)}
									>
										{submitError.value}
									</Message>
								)
								: null}
						</>
					)
					: null}
			</div>
		</Dialog>
	);
}
