import type { JSX } from "preact";
import { type Signal, useSignal, useSignalEffect } from "@preact/signals";
import "../styles/report-dialog.css";
import { Dialog, Message } from "@projective/ui/feedback";
import { Button, RadioGroup } from "@projective/ui/fields";
import { useIsMobile } from "@projective/ui/hooks";
import type { PersonReportReason } from "@projective/types/ops";
import { ReportClient } from "../core/ReportClient.ts";
import { REPORT_NOUN, REPORT_REASON_OPTIONS, type ReportSubject } from "../core/report-form.ts";

/** Props for {@link ReportDialog}. */
export interface ReportDialogProps {
	/** Two-way open state (the Dialog contract: a Signal). */
	open: Signal<boolean>;
	/** What is being reported, or null before an entry point has chosen. */
	subject: ReportSubject | null;
}

/**
 * ReportDialog — the one report dialog every entry point opens (T&S R2, Decision #635): the closed list
 * of reasons a person may choose (Decision #533), one filled **Send report**, then a filed state. It
 * says, before and after, that the reported person is never told who reported them. No free text: the
 * client sends only the subject and a reason (SA §Content moderation step 1); the server freezes the
 * evidence. A bottom sheet on a phone (a positioned `Dialog` docks under `--bp-md`). Dumb: `ReportClient`.
 */
export function ReportDialog(props: ReportDialogProps): JSX.Element {
	const { open, subject } = props;
	const reason = useSignal("");
	const busy = useSignal(false);
	const filed = useSignal<"filed" | "already" | null>(null);
	const failure = useSignal<string | null>(null);
	const isMobile = useIsMobile();

	useSignalEffect(() => {
		if (!open.value) return;
		reason.value = "";
		busy.value = false;
		filed.value = null;
		failure.value = null;
	});

	async function send(): Promise<void> {
		if (!subject || !reason.value || busy.value) return;
		busy.value = true;
		failure.value = null;
		const outcome = await ReportClient.file(subject, reason.value as PersonReportReason);
		busy.value = false;
		if (outcome.kind === "refused") failure.value = outcome.message;
		else filed.value = outcome.kind;
	}

	const noun = subject ? REPORT_NOUN[subject.subjectType] : "this";
	const done = filed.value !== null;

	return (
		<Dialog
			visible={open}
			header={done ? "Report sent" : `Report ${noun}`}
			class="rpt-dlg"
			width="32rem"
			position={isMobile ? "bottom" : "center"}
			footer={
				<div class="rpt-dlg__actions">
					{done ? <Button label="Done" onClick={() => (open.value = false)} /> : (
						<>
							<Button
								label="Cancel"
								severity="secondary"
								variant="text"
								onClick={() => (open.value = false)}
							/>
							<Button
								label="Send report"
								loading={busy.value}
								disabled={!reason.value || busy.value}
								onClick={() => void send()}
							/>
						</>
					)}
				</div>
			}
		>
			<div class="rpt-dlg__body">
				{done
					? (
						<div class="rpt-dlg__filed" role="status">
							<p class="rpt-dlg__lede">
								{filed.value === "already"
									? "You've already reported this. A reviewer will look at it."
									: "Thank you. A Projective reviewer will look at it."}
							</p>
							<p class="rpt-dlg__meta">
								You'll get a notice once it has been reviewed. We never tell anyone who reported
								them.
							</p>
						</div>
					)
					: (
						<>
							<p class="rpt-dlg__lede" id="rpt-dlg-lede">
								What's wrong with{" "}
								{noun}? A reviewer looks at every report, and the person you report is never told
								who reported them.
							</p>
							{failure.value
								? <Message severity="danger" variant="subtle" size="sm">{failure.value}</Message>
								: null}
							<RadioGroup
								name="report-reason"
								orientation="vertical"
								aria-labelledby="rpt-dlg-lede"
								options={REPORT_REASON_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
								value={reason}
								disabled={busy.value}
							/>
						</>
					)}
			</div>
		</Dialog>
	);
}
