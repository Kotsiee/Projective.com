import type { JSX } from "preact";
import { type Signal, useSignal, useSignalEffect } from "@preact/signals";
import { Dialog } from "@projective/ui/feedback";
import { Button, ToggleSwitch } from "@projective/ui/fields";
import { MoneyView } from "@projective/ui/display/money";
import type { QuoteOfferView } from "@projective/types/services";
import { DEADLINE_BONUS_RATE, deadlineBonusMinor } from "@projective/types/projects";
import { ServiceFeeNote } from "@web/features/view/components/entity-view-parts.tsx";
import { offerPriceFor } from "../core/quote-labels.ts";

/** Props for {@link QuoteAcceptDialog}. */
export interface QuoteAcceptDialogProps {
	visible: Signal<boolean>;
	offer: QuoteOfferView | null;
	busy: boolean;
	/** Accept, with the buyer's deadline-bonus choice. */
	onAccept: (deadlineBonus: boolean) => void;
}

/**
 * QuoteAcceptDialog — the buyer's one step before an offer goes to their basket: what it costs, and
 * the deadline bonus they may add (Decisions #468 (B), #582 (a) ruled A). The offer's delivery date
 * (today + its turnaround) is the target the bonus is judged against; the bonus is held with the
 * escrow at checkout, paid if the approved work was sent by that date, and otherwise returned. Nothing
 * is charged here. The figure is what checkout charges: the offer with its service fee, and the floored
 * `deadlineBonusMinor`, which carries none.
 */
export function QuoteAcceptDialog(props: QuoteAcceptDialogProps): JSX.Element {
	const bonus = useSignal(false);
	useSignalEffect(() => {
		if (props.visible.value) bonus.value = false;
	});
	const o = props.offer;
	const percent = Math.round(DEADLINE_BONUS_RATE * 100);
	const bonusMinor = o ? deadlineBonusMinor(o.priceMinor) : 0;
	const price = o ? offerPriceFor("buyer", o.priceMinor, o.currency) : null;

	return (
		<Dialog
			visible={props.visible}
			header="Accept this offer?"
			width="min(30rem, 94vw)"
			class="qte-confirm"
			footer={
				<div class="qte-offer__footer">
					<p class="qte-offer__sum">
						{price && (
							<>
								Paid into escrow at checkout:{" "}
								<MoneyView
									minor={price.minor + (bonus.value ? bonusMinor : 0)}
									currency={price.currency}
									hideOrigin
								/>
								{price.fee && (
									<>
										{" · "}
										<ServiceFeeNote fee={price.fee} class="qte-offer__fee" />
									</>
								)}
							</>
						)}
					</p>
					<Button
						label="Not yet"
						severity="neutral"
						variant="outlined"
						onClick={() => (props.visible.value = false)}
					/>
					<Button
						label="Accept offer"
						severity="accent"
						rounded
						aria-busy={props.busy}
						onClick={() => {
							if (!props.busy) props.onAccept(bonus.value);
						}}
					/>
				</div>
			}
		>
			<div class="qte-offer__body">
				<p class="qte-confirm__text">
					It goes to your basket. Nothing is charged until you pay at checkout.
				</p>
				{o && <ToggleSwitch value={bonus} label={`Add a deadline bonus (+${percent}%)`} />}
				{o && (
					<p class="qte-offer__sum">
						The offer is due {o.turnaroundDays === 1 ? "1 day" : `${o.turnaroundDays} days`}{" "}
						after you pay. With the bonus, an extra{" "}
						<MoneyView minor={bonusMinor} currency={o.currency} hideOrigin />{" "}
						is held with the escrow: the provider earns it if the work you approve was sent by that
						date, and it comes back to you, with no fee, if not.
					</p>
				)}
			</div>
		</Dialog>
	);
}
