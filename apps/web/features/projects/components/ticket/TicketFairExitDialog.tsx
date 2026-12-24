import type { JSX } from "preact";
import { type Signal, useSignal, useSignalEffect } from "@preact/signals";
import { useRef } from "preact/hooks";
import "../../styles/fair-exit.css";
import { Dialog, Message } from "@projective/ui/feedback";
import { Button, SelectButton } from "@projective/ui/fields";
import { MetaLine } from "@projective/ui/display";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import type { TicketExited, TicketFairExitPreview } from "../../types/projects-types.ts";
import { readDevSeam } from "@web/utils/dev-seam.ts";
import { SettlementService } from "../../core/SettlementService.ts";
import {
	canConfirmFairExit,
	contestWindowSentence,
	defaultFairExitTier,
	FAIR_EXIT_BASIS_TEXT,
	offeredTierOptions,
	parseFairExitTier,
	parseForcedFloor,
	quoteFor,
	ticketBlockedText,
	tierLabel,
	withForcedTicketFloor,
} from "../../core/fair-exit-model.ts";
import { FairExitShareLabel } from "../FairExitShareLabel.tsx";

const SHARE_HINT_ID = "tkt-fexit-share-hint";

/**
 * TicketFairExitDialog — the client's "End this ticket" confirmation (Decision #338 ruling P2 (a),
 * Decision #594), the one-ticket sibling of `FairExitDialog`, in its classes (`styles/fair-exit.css`).
 * Opening it reads `GET …/tickets/:ticketId/fair-exit`: the ticket's floor — the least its work has
 * earned, and why — and one quote per tier with the floor applied. The switch offers only the tiers at
 * or above the floor and opens on the lowest; the figures are the server's, exactly what the contest
 * window then settles, and the dialog says plainly that the work stops now and the refund arrives when
 * the window closes. A prepaid ticket nobody claimed comes back whole at once and offers no tier. A
 * ticket the door would refuse (settled · its window open · no stage · nothing held · a dispute) says
 * why and offers no confirm. Its stage stays open. Initial focus lands on **Keep ticket open**; a
 * `Dialog`, so it docks as a bottom sheet below `--bp-md`. The `fairExitFloor` dev axis forces the
 * floor, client-side only.
 */
export interface TicketFairExitDialogProps {
	/** Visibility, owned by the caller (the overlay contract is signal-first). */
	open: Signal<boolean>;
	/** The engagement's route address (`prj-…`). */
	projectId: string;
	/** The ticket's route address (`tkt-…`). */
	ticketSlug: string;
	/** The ticket's title, until the preview answers with its own. */
	ticketTitle: string;
	/** The ticket was ended; `message` is the server's notice. */
	onExited: (result: TicketExited, message: string | null) => void;
}

export function TicketFairExitDialog(props: TicketFairExitDialogProps): JSX.Element {
	const { open, onExited } = props;
	const mask = useMaskFigures();
	const preview = useSignal<TicketFairExitPreview | null>(null);
	const loading = useSignal(false);
	const loadError = useSignal<string | null>(null);
	const tierValue = useSignal<string>("");
	const busy = useSignal(false);
	const submitError = useSignal<string | null>(null);
	const target = useRef({ projectId: props.projectId, ticketSlug: props.ticketSlug });
	target.current = { projectId: props.projectId, ticketSlug: props.ticketSlug };
	const request = useRef(0);
	const actionsRef = useRef<HTMLDivElement>(null);

	async function load(): Promise<void> {
		const { projectId, ticketSlug } = target.current;
		const my = ++request.current;
		preview.value = null;
		loadError.value = null;
		submitError.value = null;
		tierValue.value = "";
		loading.value = true;
		const res = await SettlementService.previewTicketFairExit(projectId, ticketSlug);
		if (my !== request.current) return;
		loading.value = false;
		if (!res.ok || !res.data) {
			loadError.value = res.message ??
				"Couldn't read the Fair Exit figures. Try again.";
			return;
		}
		const read = withForcedTicketFloor(res.data, parseForcedFloor(readDevSeam()?.fairExitFloor));
		tierValue.value = String(defaultFairExitTier(read.lowestFloor));
		preview.value = read;
	}

	useSignalEffect(() => {
		if (open.value) void load();
		else request.current++;
	});

	async function confirm(): Promise<void> {
		const tier = parseFairExitTier(tierValue.value);
		const { projectId, ticketSlug } = target.current;
		if (tier === null || !canConfirmFairExit(preview.value, tier, busy.value)) return;
		busy.value = true;
		submitError.value = null;
		const res = await SettlementService.cancelTicketFairExit(projectId, ticketSlug, tier);
		busy.value = false;
		if (!res.ok || !res.data) {
			submitError.value = res.message ?? "The ticket couldn't be ended. Try again.";
			return;
		}
		open.value = false;
		onExited(res.data, res.message ?? null);
	}

	const current = preview.value;
	const tier = parseFairExitTier(tierValue.value);
	const quote = quoteFor(current, tier);
	const name = current?.ticketTitle ?? props.ticketTitle;
	const prepaid = current?.basis === "unclaimed_prepaid";
	const options = current && !prepaid ? offeredTierOptions(current.lowestFloor) : [];
	const floorFacts = current && !prepaid && current.floorTier > 0 && current.basis
		? [
			{ text: `Its work has earned at least ${tierLabel(current.floorTier)}`, tabular: true },
			FAIR_EXIT_BASIS_TEXT[current.basis],
		]
		: null;

	return (
		<Dialog
			visible={open}
			header="End this ticket under Fair Exit?"
			role="alertdialog"
			class="fexit"
			width="34rem"
			initialFocusRef={actionsRef}
			footer={
				<div ref={actionsRef} class="fexit__actions">
					<Button
						label="Keep ticket open"
						severity="secondary"
						variant="text"
						onClick={() => (open.value = false)}
					/>
					<Button
						label="End ticket"
						severity="danger"
						loading={busy.value}
						disabled={!canConfirmFairExit(current, tier, busy.value)}
						onClick={() => void confirm()}
					/>
				</div>
			}
		>
			<div class="fexit__body">
				{prepaid
					? (
						<p class="fexit__lede">
							Ending <strong>{name}</strong>{" "}
							stops it. Nobody claimed it, so all the money held for it returns to you now, service
							fee included.
						</p>
					)
					: (
						<p class="fexit__lede">
							Ending <strong>{name}</strong>{" "}
							stops its work; its stage stays open.{options.length > 1
								? " Choose how much was delivered: it settles at that share, or at what the work has already earned if that is more."
								: null}
						</p>
					)}

				{current?.exitable && !prepaid
					? (
						<div class="fexit__tiers">
							<FairExitShareLabel hintId={SHARE_HINT_ID} refundedTo="you" />
							{options.length > 1
								? (
									<SelectButton
										options={options}
										value={tierValue}
										disabled={busy.value}
										aria-label="Share of the work delivered"
										aria-describedby={SHARE_HINT_ID}
										fluid
									/>
								)
								: (
									<p class="fexit__meta">
										It settles at 100%: its work has already earned all of it.
									</p>
								)}
						</div>
					)
					: null}

				{loading.value
					? <p class="fexit__meta" role="status">Reading the escrow held for this ticket…</p>
					: null}

				{loadError.value
					? (
						<div class="fexit__notice">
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

				{current?.blocked
					? (
						<Message severity="info" variant="subtle" size="sm">
							{ticketBlockedText(current.blocked)}
						</Message>
					)
					: null}

				{current?.exitable && quote
					? (
						<dl class="fexit__figures" aria-live="polite">
							<div class="fexit__row">
								<dt class="fexit__term">Paid to the freelancer</dt>
								<dd class="fexit__value">{mask(quote.freelancerPaidLabel)}</dd>
							</div>
							<div class="fexit__row">
								<dt class="fexit__term">Commission on that share</dt>
								<dd class="fexit__value">{mask(quote.feeLabel)}</dd>
							</div>
							{quote.serviceFeeCents > 0
								? (
									<div class="fexit__row">
										<dt class="fexit__term">Service fee on the work delivered</dt>
										<dd class="fexit__value">{mask(quote.serviceFeeLabel)}</dd>
									</div>
								)
								: null}
							<div class="fexit__row fexit__row--total">
								<dt class="fexit__term">Refunded to you</dt>
								<dd class="fexit__value">{mask(quote.clientRefundedLabel)}</dd>
							</div>
						</dl>
					)
					: null}

				{current?.exitable && floorFacts
					? <MetaLine class="fexit__raised-line" items={floorFacts} />
					: null}

				{current?.exitable
					? (
						<>
							{prepaid
								? null
								: <p class="fexit__meta">{contestWindowSentence(current.contestHours)}</p>}
							<p class="fexit__meta">
								{[
									`${mask(current.heldLabel)} held`,
									prepaid ? FAIR_EXIT_BASIS_TEXT.unclaimed_prepaid : null,
									"this cannot be undone",
								].filter(Boolean).join(" · ")}
							</p>
						</>
					)
					: null}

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
			</div>
		</Dialog>
	);
}
