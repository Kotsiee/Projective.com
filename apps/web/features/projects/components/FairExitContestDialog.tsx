import type { JSX } from "preact";
import { type Signal, untracked, useSignal, useSignalEffect } from "@preact/signals";
import { useRef } from "preact/hooks";
import "../styles/ticket-fair-exit.css";
import { Dialog, Message } from "@projective/ui/feedback";
import { Button, FormControl, Textarea } from "@projective/ui/fields";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import type { FairExitContested, FairExitState } from "../types/projects-types.ts";
import { SettlementService } from "../core/SettlementService.ts";
import {
	canSendContest,
	CONTEST_STATEMENT_MAX,
	contestInvitation,
	tierLabel,
} from "../core/fair-exit-model.ts";

/**
 * FairExitContestDialog — the payee's contest of a Fair Exit inside its window (Decision #594,
 * `POST /api/projects/:id/tickets/:ticketId/contest`), shaped like the ticket dispute's raise form
 * (`DisputeCaseDialog`): one lede saying what happens to the money, one meta line on who answers and
 * how it settles, the account `Textarea` (required, 1–4,000 characters, in a `FormControl` with its
 * counter), and **Contest the tier** — the region's one filled control, the raise form's tier. The
 * escape hatch is ghost and holds initial focus. A refusal (the window closed, already contested)
 * stays beside the control; the database decides.
 */
export interface FairExitContestDialogProps {
	/** Visibility, owned by the caller (the overlay contract is signal-first). */
	open: Signal<boolean>;
	/** The engagement's route address (`prj-…`). */
	projectId: string;
	/** The ticket's route address (`tkt-…`). */
	ticketSlug: string;
	ticketTitle: string;
	/** The window being contested; null renders nothing to send. */
	state: FairExitState | null;
	/** The contest opened a dispute; `message` is the server's notice. */
	onContested: (result: FairExitContested, message: string | null) => void;
}

export function FairExitContestDialog(props: FairExitContestDialogProps): JSX.Element {
	const { open, onContested } = props;
	const mask = useMaskFigures();
	const statement = useSignal("");
	const busy = useSignal(false);
	const submitError = useSignal<string | null>(null);
	const keepRef = useRef<HTMLDivElement>(null);

	useSignalEffect(() => {
		if (!open.value) return;
		untracked(() => {
			statement.value = "";
			submitError.value = null;
		});
	});

	async function send(): Promise<void> {
		const state = props.state;
		if (!state || !canSendContest(statement.value, busy.value)) return;
		busy.value = true;
		submitError.value = null;
		const res = await SettlementService.contestFairExit(props.projectId, props.ticketSlug, {
			windowId: state.windowId,
			statement: statement.value.trim(),
			fileIds: [],
		});
		busy.value = false;
		if (!res.ok || !res.data) {
			submitError.value = res.errors?.statement ?? res.message ??
				"The contest couldn't be sent. Try again.";
			return;
		}
		open.value = false;
		onContested(res.data, res.message ?? null);
	}

	const state = props.state;
	const invitation = state ? contestInvitation(state) : null;
	const count = statement.value.length;

	return (
		<Dialog
			visible={open}
			header="Contest this Fair Exit"
			class="fexit-contest"
			width="34rem"
			initialFocusRef={keepRef}
			footer={
				<div ref={keepRef} class="fexit-contest__actions">
					<Button
						label="Keep the Fair Exit"
						severity="secondary"
						variant="text"
						onClick={() => (open.value = false)}
					/>
					<Button
						label="Contest the tier"
						loading={busy.value}
						disabled={!state?.canContest || !canSendContest(statement.value, busy.value)}
						onClick={() => void send()}
					/>
				</div>
			}
		>
			<div class="fexit-contest__body">
				{state
					? (
						<p class="fexit-contest__lede">
							"{props.ticketTitle}" was ended under Fair Exit at {tierLabel(state.tier)}, so{" "}
							{mask(state.freelancerPaidLabel)}{" "}
							is due to you when its window closes. Contest the tier if the work earned more: the
							payment stays held and a dispute opens.
						</p>
					)
					: null}
				<p class="fexit-contest__meta">
					The client has 48 hours to respond. Either of you can offer a split, which settles the
					case if the other accepts. Otherwise a Projective auditor rules.
				</p>
				{invitation ? <p class="fexit-contest__meta">{invitation}</p> : null}
				<FormControl
					label="Why the work earned more"
					required
					hintMode="inline"
					note={`${count.toLocaleString("en-GB")} / ${
						CONTEST_STATEMENT_MAX.toLocaleString("en-GB")
					}`}
				>
					{({ id, describedBy, required }) => (
						<Textarea
							id={id}
							aria-describedby={describedBy}
							required={required}
							value={statement}
							rows={4}
							autoResize
							maxRows={10}
							maxLength={CONTEST_STATEMENT_MAX}
							fluid
							disabled={busy.value}
							placeholder="What was delivered, and what the tier leaves out."
						/>
					)}
				</FormControl>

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
