import type { JSX } from "preact";
import { type Signal, useSignal, useSignalEffect } from "@preact/signals";
import { useRef } from "preact/hooks";
import "../styles/fair-exit.css";
import { Dialog, Message } from "@projective/ui/feedback";
import { Button, SelectButton } from "@projective/ui/fields";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import type { FairExitPreview, StageExited } from "../types/projects-types.ts";
import { readDevSeam } from "@web/utils/dev-seam.ts";
import { SettlementService } from "../core/SettlementService.ts";
import {
	blockedText,
	canConfirmFairExit,
	contestWindowSentence,
	defaultFairExitTier,
	fairExitConsequences,
	offeredTierOptions,
	parseFairExitTier,
	parseForcedFloor,
	quoteFor,
	withForcedFloors,
} from "../core/fair-exit-model.ts";
import { FairExitRaised } from "./FairExitRaised.tsx";
import { FairExitShareLabel } from "./FairExitShareLabel.tsx";

const SHARE_HINT_ID = "fexit-share-hint";

/**
 * FairExitDialog — the reviewer's "End stage (Fair Exit)" confirmation (Decisions #198, #338 ruling P1,
 * #594). Opening it reads the stage's preview — one server-computed quote per tier, each ticket's floor
 * applied — and the reviewer picks a share of the work delivered. The server's floor for each ticket is
 * the least it settles at; the share only raises it, so the switch offers only the tiers at or above the
 * lowest floor, opens on the lowest of them, and names each ticket a higher floor holds up. The figures
 * shown are exactly what the contest windows then settle, because the door reports the same quote; the
 * dialog says plainly that the work stops now and the refund arrives when the windows close. The island
 * formats nothing and computes nothing. The Dev Context Switcher's `fairExitFloor` axis forces every
 * floor here, client-side only.
 *
 * It owns its own read, choice and write, so the explorer only opens it and hears the result. A stage
 * the door would refuse (already settled, nothing held) says why and offers no confirm; a refused or
 * failed exit stays in the dialog beside the control that produced it. Ending a stage cannot be undone,
 * so initial focus lands on "Keep stage open", never on the confirm.
 */
export interface FairExitDialogProps {
	/** Visibility, owned by the caller (the shared overlay contract is signal-first). */
	open: Signal<boolean>;
	/** The project's route address (`prj-…`). */
	projectId: string;
	/** The stage to end — its uuid or `stg-…` slug; null renders nothing to confirm. */
	stageId: string | null;
	/** The stage as the surface names it, until the preview answers with its own name. */
	stageName: string | null;
	/** The exit settled; `message` is the server's notice. */
	onExited: (result: StageExited, message: string | null) => void;
}

interface FairExitTarget {
	projectId: string;
	stageId: string | null;
}

export function FairExitDialog(props: FairExitDialogProps): JSX.Element {
	const { open, stageName, onExited } = props;
	const mask = useMaskFigures();
	const preview = useSignal<FairExitPreview | null>(null);
	const loading = useSignal(false);
	const loadError = useSignal<string | null>(null);
	const tierValue = useSignal<string>("");
	const busy = useSignal(false);
	const submitError = useSignal<string | null>(null);
	const target = useRef<FairExitTarget>({ projectId: props.projectId, stageId: props.stageId });
	target.current = { projectId: props.projectId, stageId: props.stageId };
	const request = useRef(0);
	const actionsRef = useRef<HTMLDivElement>(null);

	async function load(): Promise<void> {
		const { projectId, stageId } = target.current;
		const my = ++request.current;
		preview.value = null;
		loadError.value = null;
		submitError.value = null;
		tierValue.value = "";
		if (!stageId) {
			loadError.value = "Open a stage before ending it.";
			return;
		}
		loading.value = true;
		const res = await SettlementService.previewFairExit(projectId, stageId);
		if (my !== request.current) return;
		loading.value = false;
		if (!res.ok || !res.data) {
			loadError.value = res.message ??
				"Couldn't read the Fair Exit figures. Try again.";
			return;
		}
		const read = withForcedFloors(res.data, parseForcedFloor(readDevSeam()?.fairExitFloor));
		tierValue.value = String(defaultFairExitTier(read.lowestFloor));
		preview.value = read;
	}

	useSignalEffect(() => {
		if (open.value) void load();
		else request.current++;
	});

	async function confirm(): Promise<void> {
		const tier = parseFairExitTier(tierValue.value);
		const { projectId, stageId } = target.current;
		if (!stageId || tier === null || !canConfirmFairExit(preview.value, tier, busy.value)) return;
		busy.value = true;
		submitError.value = null;
		const res = await SettlementService.cancelStageFairExit(projectId, stageId, tier);
		busy.value = false;
		if (!res.ok || !res.data) {
			submitError.value = res.message ?? "The stage couldn't be ended. Try again.";
			return;
		}
		open.value = false;
		onExited(res.data, res.message ?? null);
	}

	const current = preview.value;
	const tier = parseFairExitTier(tierValue.value);
	const quote = quoteFor(current, tier);
	const name = current?.stageName ?? stageName ?? "this stage";
	const consequences = current ? fairExitConsequences(current) : [];
	const options = current ? offeredTierOptions(current.lowestFloor) : [];

	return (
		<Dialog
			visible={open}
			header="End stage under Fair Exit?"
			role="alertdialog"
			class="fexit"
			width="34rem"
			initialFocusRef={actionsRef}
			footer={
				<div ref={actionsRef} class="fexit__actions">
					<Button
						label="Keep stage open"
						severity="secondary"
						variant="text"
						onClick={() => (open.value = false)}
					/>
					<Button
						label="End stage and settle"
						severity="danger"
						loading={busy.value}
						disabled={!canConfirmFairExit(current, tier, busy.value)}
						onClick={() => void confirm()}
					/>
				</div>
			}
		>
			<div class="fexit__body">
				<p class="fexit__lede">
					Ending <strong>{name}</strong> stops its work and closes the stage.{options.length > 1
						? " Choose how much was delivered: each ticket settles at that share, or at what its work has already earned if that is more."
						: null}
				</p>

				{current?.exitable
					? (
						<div class="fexit__tiers">
							<FairExitShareLabel hintId={SHARE_HINT_ID} refundedTo="the client" />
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
										Every ticket settles at 100%: its work has already earned all of it.
									</p>
								)}
						</div>
					)
					: null}

				{loading.value
					? <p class="fexit__meta" role="status">Reading the escrow held on this stage…</p>
					: null}

				{loadError.value
					? (
						<div class="fexit__notice">
							<Message severity="danger" variant="subtle" size="sm">{loadError.value}</Message>
							<Button
								label="Try again"
								severity="secondary"
								variant="text"
								size="sm"
								onClick={() => void load()}
							/>
						</div>
					)
					: null}

				{current?.blocked
					? (
						<Message severity="info" variant="subtle" size="sm">
							{blockedText(current.blocked)}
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
								<dt class="fexit__term">Refunded to the client</dt>
								<dd class="fexit__value">{mask(quote.clientRefundedLabel)}</dd>
							</div>
						</dl>
					)
					: null}

				{current?.exitable ? <FairExitRaised floors={current.floors} tier={tier} /> : null}

				{current?.exitable
					? (
						<>
							<p class="fexit__meta">{contestWindowSentence(current.contestHours)}</p>
							<p class="fexit__meta">
								{mask(
									[`${current.heldLabel} held`, ...consequences, "this cannot be undone"].join(
										" · ",
									),
								)}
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
