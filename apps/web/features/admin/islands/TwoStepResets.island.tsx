import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import "../styles/two-step-resets.css";
import { MFA_RESET_HOLD_HOURS, type TwoStepResetRequest } from "@projective/types/auth";
import { Button, Checkbox } from "@projective/ui/fields";
import { Dialog, Message } from "@projective/ui/feedback";
import { EmptyState } from "@projective/ui/utils";
import { TwoStepClient } from "@features/auth/core/two-step-client.ts";
import { proofsLine, requesterLine, RESET_METHOD_COPY } from "../core/two-step-resets.ts";

/** Props for {@link TwoStepResets}. */
export interface TwoStepResetsProps {
	/** The open requests the server read for this operator (or the dev preview's sample). */
	initial: TwoStepResetRequest[];
	preview: boolean;
}

/**
 * TwoStepResets — the operator console for lost authenticators (Decision #612 (A)). Each open request
 * says who asked, when, the proofs it carried and how the person must be re-verified: against their
 * payout account's KYC when they have a verified one, otherwise by the proofs. The reset asks the
 * operator to confirm that re-verification, then turns two-step verification off for the person and
 * sends them a required notice. The reset's audit row starts the withdrawal hold
 * (`mfa_reset_hold_hours`, Decision #612 (B)), which the dialog states.
 */
export default function TwoStepResets(props: TwoStepResetsProps): JSX.Element {
	const requests = useSignal<TwoStepResetRequest[]>(props.initial);
	const active = useSignal<TwoStepResetRequest | null>(null);
	const open = useSignal(false);
	const reverified = useSignal(false);
	const busy = useSignal(false);
	const error = useSignal<string | null>(null);
	const done = useSignal<string | null>(null);

	function choose(request: TwoStepResetRequest): void {
		active.value = request;
		reverified.value = false;
		error.value = null;
		open.value = true;
	}

	async function reset(): Promise<void> {
		const request = active.value;
		if (!request || busy.value || !reverified.value) return;
		busy.value = true;
		error.value = null;
		const res = await TwoStepClient.reset(request.userId, request.method);
		busy.value = false;
		if (!res.ok) {
			error.value = res.message ?? "The reset didn't go through.";
			return;
		}
		open.value = false;
		requests.value = requests.value.filter((r) => r.userId !== request.userId);
		done.value = `Two-step verification is off for ${
			requesterLine(request)
		}, and they've been told.`;
	}

	const request = active.value;
	const copy = request ? RESET_METHOD_COPY[request.method] : null;

	return (
		<div class="tsr">
			<header class="tsr__head">
				<h1 class="tsr__title">Two-step resets</h1>
				<p class="tsr__lede">
					People who lost their authenticator and asked for two-step verification to be turned off.
					Re-verify each one before you reset.
				</p>
			</header>

			{props.preview
				? (
					<Message severity="info" variant="subtle" size="sm">
						Preview: sample requests from the Dev Context Switcher. A reset of one still goes to the
						database, which refuses it.
					</Message>
				)
				: null}
			<p class="tsr__live" role="status">{done.value ?? ""}</p>

			{requests.value.length === 0
				? (
					<EmptyState
						title="No open requests"
						description="Nobody is waiting for a two-step reset."
					/>
				)
				: (
					<ul class="tsr__list" aria-label="Open reset requests">
						{requests.value.map((r) => (
							<li key={r.userId} class="tsr__row">
								<div class="tsr__text">
									<span class="tsr__who">{requesterLine(r)}</span>
									<span class="tsr__meta">
										<time dateTime={r.requestedAt}>{new Date(r.requestedAt).toLocaleString()}</time>
										{" · "}
										{proofsLine(r.proofs)}
										{" · "}
										{RESET_METHOD_COPY[r.method].label}
									</span>
								</div>
								<Button
									label="Reset…"
									severity="secondary"
									variant="outlined"
									size="sm"
									aria-label={`Reset two-step verification for ${requesterLine(r)}`}
									onClick={() => choose(r)}
								/>
							</li>
						))}
					</ul>
				)}

			<Dialog
				visible={open}
				header="Reset two-step verification"
				width="var(--overlay-w-md)"
				class="tsr-dialog"
				footer={
					<div class="tsr-dialog__actions">
						<Button
							label="Cancel"
							variant="text"
							severity="secondary"
							onClick={() => (open.value = false)}
						/>
						<Button
							label="Reset"
							severity="danger"
							loading={busy.value}
							disabled={!reverified.value}
							onClick={reset}
						/>
					</div>
				}
			>
				{request && copy
					? (
						<div class="tsr-dialog__body">
							<p class="tsr-dialog__lede">
								<strong>{requesterLine(request)}</strong> asked to turn two-step verification off.
							</p>
							<ul class="tsr-dialog__list">
								<li>{copy.label}.</li>
								<li>Every authenticator on their account is removed.</li>
								<li>They get a notice.</li>
								<li>
									Their withdrawals wait {MFA_RESET_HOLD_HOURS}{" "}
									hours, in case it wasn't them who asked.
								</li>
							</ul>
							<Checkbox value={reverified} label={copy.attest} />
							{error.value ? <p class="tsr-dialog__error" role="alert">{error.value}</p> : null}
						</div>
					)
					: null}
			</Dialog>
		</div>
	);
}
