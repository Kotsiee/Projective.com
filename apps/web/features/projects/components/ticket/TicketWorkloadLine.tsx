import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import "../../styles/ticket-workload.css";
import { MetaLine } from "@projective/ui/display";
import { Button } from "@projective/ui/fields";
import type { BoardWorkloadReport } from "../../types/projects-types.ts";
import { workloadReportFacts, workloadReportSentence } from "../../core/workload-report-model.ts";

/**
 * TicketWorkloadLine — a ticket's workload report under the ticket view's meta bar (PM-WP5a; PRODUCT_SPEC
 * §Dispute Mechanism: Workload Intensity Reporting), for whoever can read it while the ticket is hidden:
 * its reporter and the client's reviewers. One meta line — "Workload report · W_i 1 · suggested 2 · 31h
 * 20m left · until 30 Nov, 06:00 UTC", every figure and the countdown `tabular-nums`, re-read each
 * minute — then the reason as body text, then one sentence for the reader. A reviewer who may answer
 * gets **Raise W_i** (tier 3, the decision's one filled control), which opens the answer dialog. A closed
 * report is its one meta line. Never a box; the Hidden state's lifecycle Tag stays on the board's card.
 */
export interface TicketWorkloadLineProps {
	report: BoardWorkloadReport;
	/** The ticket's current $W_i$ (the card's `workload`). */
	workload: number;
	/** Open the answer dialog; drawn only while the reader may answer. */
	onRaise?: () => void;
}

export function TicketWorkloadLine(props: TicketWorkloadLineProps): JSX.Element {
	const { report } = props;
	const now = useSignal(Date.now());
	// A browser timer keeps the countdown honest while the view stays open (an external API, so an effect).
	useEffect(() => {
		if (report.status !== "open") return;
		const id = setInterval(() => (now.value = Date.now()), 60_000);
		return () => clearInterval(id);
	}, [report.status]);

	const sentence = workloadReportSentence(report);
	const open = report.status === "open";
	return (
		<div class="tkv-wload">
			<MetaLine
				class="tkv-wload__facts"
				items={workloadReportFacts(report, props.workload, now.value)}
			/>
			{open && report.reason ? <p class="tkv-wload__reason">{report.reason}</p> : null}
			{sentence || (open && report.viewerCanAnswer && props.onRaise)
				? (
					<p class="tkv-wload__act">
						{sentence ? <span class="tkv-wload__sentence">{sentence}</span> : null}
						{open && report.viewerCanAnswer && props.onRaise
							? <Button label="Raise W_i" severity="primary" size="sm" onClick={props.onRaise} />
							: null}
					</p>
				)
				: null}
		</div>
	);
}
