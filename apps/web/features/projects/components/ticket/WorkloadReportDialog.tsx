import type { JSX } from "preact";
import { type Signal, untracked, useSignal, useSignalEffect } from "@preact/signals";
import { useRef } from "preact/hooks";
import "../../styles/ticket-workload.css";
import { Dialog, Message } from "@projective/ui/feedback";
import { Button, FormControl, NumberStepper, Textarea } from "@projective/ui/fields";
import {
	type BoardCard,
	type BoardWorkloadReport,
	formatIntensity,
	WORKLOAD_REPORT_REASON_MAX,
	WORKLOAD_REPORT_WINDOW_HOURS,
} from "../../types/projects-types.ts";
import { BoardService } from "../../core/BoardService.ts";
import {
	canRaiseWorkload,
	canSendWorkloadReport,
	suggestedWorkloadDefault,
} from "../../core/workload-report-model.ts";

/**
 * WorkloadReportDialog — the workload report's two dialogs (PM-WP5a; PRODUCT_SPEC §Dispute Mechanism:
 * Workload Intensity Reporting), in the contest dialog's shape (`FairExitContestDialog`): one lede on
 * what happens, one meta line on what comes next, the fields, and the one commit (tier 3, the
 * workflow's filled control); the escape hatch is ghost and holds initial focus. A `Dialog`, so it docks
 * as a bottom sheet below `--bp-md`.
 *
 *  - `file` — the assignee's **Report workload**: why the $W_i$ is too low (required, at most 2,000
 *    characters, with its counter) and an optional suggested $W_i$ above the current one. **Report**
 *    sends `POST /api/projects/ticket/workload-report` `{ action: "file" }`.
 *  - `answer` — a client reviewer's **Raise W_i**: the reason and the suggestion as the freelancer gave
 *    them, then the new $W_i$, above the current one. **Raise W_i** sends `{ action: "answer" }`.
 *
 * A refusal stays beside the control; the database decides.
 */
export interface WorkloadReportDialogProps {
	/** Visibility, owned by the caller (the overlay contract is signal-first). */
	open: Signal<boolean>;
	mode: "file" | "answer";
	/** The engagement's route address (`prj-…`). */
	projectId: string;
	card: BoardCard;
	/** The report being answered (`answer` only). */
	report?: BoardWorkloadReport | null;
	/** The door answered; `card` is the ticket as the board now reads it. */
	onDone: (card: BoardCard, message: string | null) => void;
}

export function WorkloadReportDialog(props: WorkloadReportDialogProps): JSX.Element {
	const { open, mode, onDone } = props;
	const current = props.card.workload;
	const reason = useSignal("");
	const intensity = useSignal<number | null>(suggestedWorkloadDefault(current));
	const busy = useSignal(false);
	const submitError = useSignal<string | null>(null);
	const keepRef = useRef<HTMLDivElement>(null);

	useSignalEffect(() => {
		if (!open.value) return;
		untracked(() => {
			reason.value = "";
			intensity.value = mode === "answer" && props.report?.reportedIntensity
				? Math.max(props.report.reportedIntensity, suggestedWorkloadDefault(current))
				: suggestedWorkloadDefault(current);
			submitError.value = null;
		});
	});

	const ready = mode === "file"
		? canSendWorkloadReport({
			reason: reason.value,
			suggested: intensity.value,
			current,
			busy: busy.value,
		})
		: canRaiseWorkload({ next: intensity.value, current, busy: busy.value });

	async function send(): Promise<void> {
		if (!ready) return;
		busy.value = true;
		submitError.value = null;
		const res = mode === "file"
			? await BoardService.workloadReport({
				action: "file",
				projectId: props.projectId,
				ticketId: props.card.id,
				reason: reason.value.trim(),
				suggestedIntensity: intensity.value,
			})
			: await BoardService.workloadReport({
				action: "answer",
				projectId: props.projectId,
				ticketId: props.card.id,
				reportId: props.report?.reportId ?? "",
				newIntensity: intensity.value ?? current,
			});
		busy.value = false;
		if (!res.ok || !res.data) {
			submitError.value = res.errors?.reason ?? res.errors?.suggestedIntensity ??
				res.errors?.newIntensity ??
				res.message ?? "That could not be sent — please try again.";
			return;
		}
		open.value = false;
		onDone(res.data.card, res.message ?? null);
	}

	const count = reason.value.length;
	const report = props.report ?? null;
	return (
		<Dialog
			visible={open}
			header={mode === "file" ? "Report this ticket's workload?" : "Raise this ticket's W_i?"}
			class="wload-dialog"
			width="34rem"
			initialFocusRef={keepRef}
			footer={
				<div ref={keepRef} class="wload-dialog__actions">
					<Button
						label={mode === "file" ? "Keep working" : "Not now"}
						severity="secondary"
						variant="text"
						onClick={() => (open.value = false)}
					/>
					<Button
						label={mode === "file" ? "Report" : "Raise W_i"}
						severity="primary"
						loading={busy.value}
						disabled={!ready}
						onClick={() => void send()}
					/>
				</div>
			}
		>
			<div class="wload-dialog__body">
				{mode === "file"
					? (
						<>
							<p class="wload-dialog__lede">
								"{props.card.title}" carries a W_i of{" "}
								{formatIntensity(current)}. Reporting it pauses the work and hides the ticket for
								{" "}
								{WORKLOAD_REPORT_WINDOW_HOURS}{" "}
								hours while the client decides. No money moves: you stay on the ticket and its
								escrow stays held.
							</p>
							<p class="wload-dialog__meta">
								If the client raises the W_i, work resumes at the new figure. If the window ends
								unanswered, work resumes at the current one and both sides are penalised.
							</p>
							<FormControl
								label="Why the W_i is too low"
								required
								hintMode="inline"
								note={`${count.toLocaleString("en-GB")} / ${
									WORKLOAD_REPORT_REASON_MAX.toLocaleString("en-GB")
								}`}
							>
								{({ id, describedBy, required }) => (
									<Textarea
										id={id}
										aria-describedby={describedBy}
										required={required}
										value={reason}
										rows={4}
										autoResize
										maxRows={10}
										maxLength={WORKLOAD_REPORT_REASON_MAX}
										fluid
										disabled={busy.value}
										placeholder="What the work involves that its W_i leaves out."
									/>
								)}
							</FormControl>
						</>
					)
					: (
						<>
							<p class="wload-dialog__lede">
								The freelancer says "{props.card.title}" needs more than its W_i of{" "}
								{formatIntensity(current)}
								{report?.reportedIntensity
									? ` and suggests ${formatIntensity(report.reportedIntensity)}`
									: ""}. Raising it resumes the work at the new figure.
							</p>
							{report?.reason ? <p class="wload-dialog__meta">{report.reason}</p> : null}
						</>
					)}
				<FormControl
					label={mode === "file" ? "Suggested W_i" : "New W_i"}
					hint={`Above the current ${formatIntensity(current)}.`}
					hintMode="inline"
				>
					{({ id, describedBy }) => (
						<NumberStepper
							id={id}
							aria-describedby={describedBy}
							value={intensity}
							min={current}
							max={99.99}
							step={0.5}
							disabled={busy.value}
							valueText={(v) => `W_i ${formatIntensity(v)}`}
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
