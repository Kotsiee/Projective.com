import type { JSX } from "preact";
import type { Signal } from "@preact/signals";
import { Dialog } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { RevealHold } from "@projective/ui/utils";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import {
	BANK_LABEL,
	cardMinimumNote,
	feeInCharge,
	listedReference,
	payableOn,
	PROVIDER_LABEL,
	serviceFeeLine,
} from "../core/checkout-model.ts";
import { Amount } from "./Amount.tsx";
import type { CheckoutSessionContext, SavedCard } from "../types/checkout-types.ts";

/**
 * ConfirmPayDialog — the last step before money moves.
 *
 * A modal rather than an inline confirm because the grammar is the point: it removes the escape route
 * deliberately, which is correct for an action that cannot be taken back and wrong for anything that
 * can. It mirrors the wallet's `ConfirmMoveModal`, which is the platform's established shape for an
 * irreversible money action, so a buyer meets one confirmation pattern rather than two.
 *
 * **The commit is tier 1.** A purchase is not destructive, so `danger` would overstate it; it is also
 * not routine, so the default filled primary — the same treatment as "Save" — would understate it.
 * It is the `accent` pill every money commit wears (DESIGN_SYSTEM §B.8.1, Decisions #157 and #424),
 * and it carries the exact server-formatted amount: a button reading "Confirm" asks the buyer to
 * remember what they were told, and one reading "Pay £1,225.00" does not. When the charge is converted
 * into the buyer's own currency (Decision #435), that exact charge is the figure and the button, with
 * the listed total, the locked rate and the margin beside it. Otherwise the charge is the order's own
 * total in the listings' currency, printed pinned in that currency: the figure and the button name it,
 * never the display-currency estimate, which stays on the summary rail (FCA N29).
 *
 * **The outcome is not shown here.** The dialog closes the moment a charge lands and the body's
 * result panel takes focus, so there is exactly one place an outcome is rendered — including
 * `requires_action`, whose hand-off link must survive the dialog being dismissed.
 */

// #region Props
/** Props for {@link ConfirmPayDialog}. */
export interface ConfirmPayDialogProps {
	/** Controlled visibility, so the body can close it when a result lands. */
	open: Signal<boolean>;
	/** The projection being confirmed — the source of every figure printed here. */
	session: CheckoutSessionContext;
	/** How many lines this payment covers. A count, never money. */
	lineCount: number;
	/** The card being charged, when the route is `card`. */
	card: SavedCard | null;
	/** Whether the charge is in flight. */
	busy: boolean;
	onConfirm: () => void;
}
// #endregion

/** How the money is leaving, in one phrase. */
function routeLabel(session: CheckoutSessionContext, card: SavedCard | null): string {
	const provider = session.provider;
	if (!provider) return "Not chosen yet";
	if (provider === "card" && card) {
		const tail = card.last4 ? ` ending ${card.last4}` : "";
		return `${PROVIDER_LABEL.card}${tail}`;
	}
	if (provider === "card" && session.bankFirst) return BANK_LABEL;
	return PROVIDER_LABEL[provider];
}

/** Ask the buyer to commit. */
export function ConfirmPayDialog(props: ConfirmPayDialogProps): JSX.Element {
	const { open, session, lineCount, card, busy } = props;
	const fee = serviceFeeLine(session.totals);
	const charge = session.buyerCharge;
	// Beside an exact charge the fee is exact too; an estimate only where the charge is converted.
	const feeCharged = feeInCharge(session);
	const quote = charge?.quote ?? null;
	const reference = listedReference(session);
	// A card or an express wallet is charged at least the platform's card minimum (Decision #764).
	const byCard = session.provider === "card" || session.provider === "express";
	const raised = byCard ? cardMinimumNote(session) : null;
	const payable = payableOn(session, session.provider);
	const mask = useMaskFigures();

	const footer = (
		<div class="cko-confirm__foot">
			<Button
				variant="text"
				rounded
				label="Back"
				disabled={busy}
				onClick={() => {
					open.value = false;
				}}
			/>
			<Button
				severity="accent"
				variant="filled"
				rounded
				loading={busy}
				// The SERVER's string, printed verbatim. This dialog composes no figure of its own.
				label={busy ? "Taking payment…" : `Pay ${mask(payable.display)}`}
				onClick={props.onConfirm}
			/>
		</div>
	);

	return (
		<Dialog
			visible={open}
			modal
			role="alertdialog"
			class="cko-confirm"
			header="Confirm this payment"
			footer={footer}
			closable={!busy}
			closeOnEscape={!busy}
			dismissableMask={!busy}
		>
			<div class="cko-confirm__body">
				<p class="cko-confirm__figure">
					<RevealHold label="Show amount">
						{charge && quote && reference
							? <Amount value={charge} size="hero" exact reference={reference} />
							: charge
							? <Amount value={charge} size="hero" hideOrigin pinned />
							: <Amount value={session.totals.total} size="hero" hideOrigin />}
					</RevealHold>
				</p>

				<dl class="cko-confirm__rows">
					{charge && quote && (
						<div class="cko-confirm__row">
							<dt class="cko-confirm__label">{quote.marginLabel}</dt>
							<dd class="cko-confirm__value">
								<Amount value={quote.margin} size="micro" exact />
							</dd>
						</div>
					)}
					<div class="cko-confirm__row">
						<dt class="cko-confirm__label">Paying from</dt>
						<dd class="cko-confirm__value">{session.owner.name}</dd>
					</div>
					<div class="cko-confirm__row">
						<dt class="cko-confirm__label">Method</dt>
						<dd class="cko-confirm__value">{routeLabel(session, card)}</dd>
					</div>
					<div class="cko-confirm__row">
						<dt class="cko-confirm__label">Covers</dt>
						<dd class="cko-confirm__value">
							{lineCount} {lineCount === 1 ? "item" : "items"}
						</dd>
					</div>
					{session.promo?.valid && (
						<div class="cko-confirm__row">
							<dt class="cko-confirm__label">{session.promo.label}</dt>
							<dd class="cko-confirm__value">
								−<Amount
									value={session.totals.promoDiscount}
									size="micro"
									tone="credit"
									hideOrigin
								/>
							</dd>
						</div>
					)}
					{fee && (
						<div class="cko-confirm__row">
							<dt class="cko-confirm__label">{fee.label}</dt>
							<dd class="cko-confirm__value">
								{feeCharged
									? <Amount value={feeCharged} size="micro" exact />
									: <Amount value={fee.amount} size="micro" hideOrigin />}
								<span class="cko-confirm__hint">{mask(fee.note)}</span>
							</dd>
						</div>
					)}
					{raised && session.cardCharge && (
						<div class="cko-confirm__row">
							<dt class="cko-confirm__label">Charged to your card</dt>
							<dd class="cko-confirm__value">
								<Amount value={session.cardCharge} size="micro" exact />
								<span class="cko-confirm__hint">{mask(raised)}</span>
							</dd>
						</div>
					)}
				</dl>

				<p class="cko-confirm__warn">
					<Icon name="lock" />
					<span>Once confirmed, this payment can't be reversed from here.</span>
				</p>
			</div>
		</Dialog>
	);
}
