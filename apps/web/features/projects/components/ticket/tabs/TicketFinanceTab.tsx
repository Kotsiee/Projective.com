import type { JSX } from "preact";
import { Icon, type IconName } from "@projective/ui/icons";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import type { BoardCard, TicketPaymentKind } from "../../../types/projects-types.ts";
import {
	formatTicketMoney,
	TICKET_PAYMENT_SCOPE_LABEL,
	ticketCostLines,
	ticketPaidHere,
} from "../../../types/projects-types.ts";
import { clientFeeRule } from "@projective/types/finance/fee-label";
import { commissionWords } from "../../../core/escrow-preview-model.ts";
import { ticketServiceFeeCents } from "../../../core/ticket-view.ts";

/**
 * TicketFinanceTab — where the ticket's price comes from, and where the money has actually gone.
 *
 * Two sections that answer two different questions and are never merged. The **breakdown** lists each
 * stage the ticket runs through beside its price, and their sum.
 *
 * The **movements** section is the audit history: what has been held, adjusted, charged and
 * released. An unpriced stage renders as "No rate", never as $0 — a price nobody has set and a price
 * of nothing are different facts, and a total that silently absorbs the first is a lie.
 *
 * Under the price, each side reads its own fee (Decision #764): the client the service fee added to it
 * and what they pay in all, the freelancer the commission that comes out of it. Neither is shown the
 * other's as theirs.
 *
 * Above both sits the ticket's funding line — is the money held, and may work start — with its one
 * action, so the tab that explains the money is also where it can be paid.
 *
 * Every figure here is formatted text, so each goes through the screen sharing mask (§B.14 tier A).
 */
export interface TicketFinanceTabProps {
	card: BoardCard;
	/**
	 * The ticket's funding line (`FundingStatus`) with its one action, built by the host so the tab and
	 * the footer share one instance's handlers. While this tab is open it is the line's only home.
	 */
	funding?: JSX.Element | null;
	/** Whether the reader is the side that pays: they read the service fee, the other side its commission. */
	payer: boolean;
}

const MOVEMENT_ICON: Record<TicketPaymentKind, IconName> = {
	hold: "lock",
	release: "check",
	fee: "tag",
	refund: "refresh",
	adjustment: "switch",
};

/** A signed movement reads with its sign, so a fee is visibly money leaving. */
function signedMoney(cents: number, currency: string): string {
	if (cents === 0) return "—";
	return `${cents < 0 ? "−" : "+"}${formatTicketMoney(Math.abs(cents), currency)}`;
}

export function TicketFinanceTab(props: TicketFinanceTabProps): JSX.Element {
	const { card } = props;
	const lines = ticketCostLines(card.stages);
	const unpriced = lines.filter((l) => l.costCents === null).length;
	const serviceFee = props.payer ? ticketServiceFeeCents(card) : 0;
	const mask = useMaskFigures();
	const money = (cents: number) => mask(formatTicketMoney(cents, card.currency));

	return (
		<div class="tkv-fin">
			{props.funding
				? (
					<section class="tkv-doc__sec" aria-labelledby="tkv-fin-fund">
						<h3 class="tkv-h" id="tkv-fin-fund">Payment &amp; work start</h3>
						{props.funding}
					</section>
				)
				: null}
			<section class="tkv-doc__sec" aria-label="Cost breakdown">
				<h3 class="tkv-h">What this ticket costs</h3>

				{lines.length === 0
					? (
						<p class="tkv-empty tkv-empty--inline">
							No stages are selected, so this ticket has no price.
						</p>
					)
					: (
						<table class="tkv-table">
							<caption class="tkv-sr">Stage cost breakdown</caption>
							<thead>
								<tr>
									<th scope="col">Stage</th>
									<th scope="col" class="tkv-table__num">Price</th>
								</tr>
							</thead>
							<tbody>
								{lines.map((l) => (
									<tr key={l.stageId}>
										<th scope="row" class="tkv-table__name">{l.name}</th>
										<td class="tkv-table__num tkv-table__total">
											{l.costCents === null
												? <span class="tkv-table__none">No rate</span>
												: money(l.costCents)}
										</td>
									</tr>
								))}
							</tbody>
							<tfoot>
								<tr>
									<th scope="row">Ticket total</th>
									<td class="tkv-table__num tkv-table__grand">
										{card.budgetCents === null ? "Not priced" : money(card.budgetCents)}
									</td>
								</tr>
								{card.budgetCents !== null && serviceFee > 0
									? (
										<>
											<tr>
												<th scope="row">Service fee</th>
												<td class="tkv-table__num">{money(serviceFee)}</td>
											</tr>
											<tr>
												<th scope="row">You pay</th>
												<td class="tkv-table__num tkv-table__grand">
													{money(card.budgetCents + serviceFee)}
												</td>
											</tr>
										</>
									)
									: null}
							</tfoot>
						</table>
					)}

				{card.budgetCents !== null && card.budgetCents > 0
					? (
						<p class="tkv-note">
							<Icon name="info" size="2xs" />
							{mask(
								props.payer
									? `The service fee is ${clientFeeRule(card.currency)}.`
									: `Commission comes out of each payment: ${
										commissionWords(card.currency, "this client releases to you")
									}.`,
							)}
						</p>
					)
					: null}

				{unpriced > 0
					? (
						<p class="tkv-note" role="status">
							<Icon name="info" size="2xs" />
							{unpriced} {unpriced === 1 ? "stage has" : "stages have"}{" "}
							no ticket rate yet, so this total is partial.
						</p>
					)
					: null}

				{/* The funding line above speaks for the money; these two facts are its fallback. */}
				{props.funding ? null : (
					<dl class="tkv-facts tkv-facts--inline">
						<div class="tkv-facts__row">
							<dt>Funding</dt>
							<dd>
								{TICKET_PAYMENT_SCOPE_LABEL[card.paymentScope]}
								<span class="tkv-facts__note">
									{card.paymentScope === "per_stage"
										? `${card.paidStageIds.length} of ${card.stages.length} ${
											card.stages.length === 1 ? "stage" : "stages"
										} paid · ${
											ticketPaidHere(card) ? "paid where it sits" : "not paid for its current stage"
										}`
										: card.paymentScope === "full"
										? "claimable in every stage"
										: "not visible to freelancers until it is paid for"}
								</span>
							</dd>
						</div>
						<div class="tkv-facts__row">
							<dt>Escrow</dt>
							<dd>{card.escrowHeld ? "Held against this ticket" : "Not held"}</dd>
						</div>
					</dl>
				)}
			</section>

			<section class="tkv-doc__sec" aria-label="Payment history">
				<h3 class="tkv-h">Movements</h3>
				{card.payments.length === 0
					? (
						<p class="tkv-empty tkv-empty--inline">
							No money has moved on this ticket yet.
						</p>
					)
					: (
						<ol class="tkv-ledger">
							{card.payments.map((p) => (
								<li key={p.id} class="tkv-ledger__row" data-kind={p.kind}>
									<span class="tkv-ledger__mark" aria-hidden="true">
										<Icon name={MOVEMENT_ICON[p.kind]} size="2xs" />
									</span>
									<span class="tkv-ledger__body">
										<span class="tkv-ledger__label">{p.label}</span>
										<span class="tkv-ledger__meta">
											{p.party ? `${p.party.name} · ` : ""}
											{p.dateLabel}
										</span>
									</span>
									<span class="tkv-ledger__state" data-state={p.state}>{p.state}</span>
									<span class="tkv-ledger__amount" data-negative={p.amountCents < 0 || undefined}>
										{mask(signedMoney(p.amountCents, card.currency))}
									</span>
								</li>
							))}
						</ol>
					)}
			</section>
		</div>
	);
}
