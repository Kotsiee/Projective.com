import type { JSX } from "preact";
import { type Signal, untracked, useSignal, useSignalEffect } from "@preact/signals";
import { useRef } from "preact/hooks";
import "../styles/claim-dialog.css";
import { Dialog, Message } from "@projective/ui/feedback";
import { Button, DatePicker, type DateValue, FormControl } from "@projective/ui/fields";
import { claimEstimateRefusal } from "../types/projects-types.ts";
import { estimateFromDay, firstEstimateDay } from "../core/claim-estimate.ts";

/**
 * ClaimTicketDialog — a freelancer's claim, with the optional estimate of when they will deliver
 * (PM-WP5b; Decision #597 (B)). One lede on what the claim does, one meta line on who sees the date,
 * the optional date, and the one commit (tier 3, the workflow's filled control); the escape hatch is
 * ghost and holds initial focus. A `Dialog`, so it docks as a bottom sheet below `--bp-md`.
 *
 * The date is a day: the estimate is the end of it, in the freelancer's own time zone, and the
 * earliest day offered is the next one, so it always falls after the claim (`projects.claim_ticket`
 * refuses one that does not, 22023). Claiming without one is fine: it counts neither way in the
 * Reliability Index. A refusal (the board's own, from the claim) stays beside the control.
 */
export interface ClaimTicketDialogProps {
	/** Visibility, owned by the board (the overlay contract is signal-first). */
	open: Signal<boolean>;
	/** The ticket's title, or `null` while closed. */
	title: string | null;
	/** The claim is in flight. */
	busy: boolean;
	/** The last claim's refusal, or `null`. */
	error: string | null;
	/**
	 * The refusal's own fix, beside it: the earning gate's "Verify and set up payouts" on a surface
	 * with no banner of its own to carry it (`useTicketClaim`).
	 */
	errorAction?: { label: string; onAction: () => void };
	/** Claim, carrying the estimate as an ISO instant, or `undefined` for none. */
	onClaim: (estimatedDeliveryAt: string | undefined) => void;
}

export function ClaimTicketDialog(props: ClaimTicketDialogProps): JSX.Element {
	const { open } = props;
	const day = useSignal<DateValue>(null);
	const localError = useSignal<string | null>(null);
	const keepRef = useRef<HTMLDivElement>(null);

	useSignalEffect(() => {
		if (!open.value) return;
		untracked(() => {
			day.value = null;
			localError.value = null;
		});
	});

	function claim(): void {
		const estimate = day.value instanceof Date ? estimateFromDay(day.value) : undefined;
		const refusal = claimEstimateRefusal(estimate, Date.now());
		if (refusal) {
			localError.value = refusal;
			return;
		}
		localError.value = null;
		props.onClaim(estimate);
	}

	const error = localError.value ?? props.error;
	return (
		<Dialog
			visible={open}
			header="Claim this ticket?"
			class="claim-dialog"
			width="30rem"
			initialFocusRef={keepRef}
			footer={
				<div ref={keepRef} class="claim-dialog__actions">
					<Button
						label="Not now"
						severity="secondary"
						variant="text"
						onClick={() => (open.value = false)}
					/>
					<Button
						label="Claim"
						severity="primary"
						loading={props.busy}
						onClick={claim}
					/>
				</div>
			}
		>
			<div class="claim-dialog__body">
				<p class="claim-dialog__lede">
					Claiming "{props.title ?? "this ticket"}" makes it yours to deliver, and its escrow is
					held for you.
				</p>
				<p class="claim-dialog__meta">
					Add the day you expect to deliver it, if you like. Your client sees it, and it can't be
					changed once you claim.
				</p>
				<FormControl label="Expected delivery" hint="Optional" hintMode="inline">
					{({ id, describedBy }) => (
						<DatePicker
							id={id}
							aria-describedby={describedBy}
							value={day}
							selectionMode="single"
							minDate={firstEstimateDay(new Date())}
							dateFormat="dd M yy"
							showIcon
							fluid
							disabled={props.busy}
						/>
					)}
				</FormControl>
				{error
					? (
						<Message
							severity="danger"
							variant="subtle"
							size="sm"
							closable
							onClose={() => (localError.value = null)}
						>
							{error}
						</Message>
					)
					: null}
				{error && props.errorAction
					? (
						<Button
							class="claim-dialog__fix"
							label={props.errorAction.label}
							variant="text"
							size="sm"
							onClick={props.errorAction.onAction}
						/>
					)
					: null}
			</div>
		</Dialog>
	);
}
