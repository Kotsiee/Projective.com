import type { JSX } from "preact";
import "../../styles/ticket-fair-exit.css";
import { MetaLine, Tag } from "@projective/ui/display";
import { Button } from "@projective/ui/fields";
import type { FairExitState, FairExitWindowStatus } from "../../types/projects-types.ts";
import {
	contestInvitation,
	FAIR_EXIT_STATUS_LABEL,
	fairExitWindowFacts,
} from "../../core/fair-exit-model.ts";

/** The window's lifecycle status tone: a live window informs, a contested one warns, a closed one rests. */
const STATUS_SEVERITY: Readonly<Record<FairExitWindowStatus, "info" | "warning" | "secondary">> = {
	open: "info",
	contested: "warning",
	settled: "secondary",
};

/**
 * TicketFairExitLine — a ticket's Fair Exit contest window in the ticket view's Finances tab, for both
 * sides (Decision #594): the window's lifecycle status as a `Tag` (Open · Contested · Settled — a
 * lifecycle status, §3 gate 7), then one meta line, "Ended under Fair Exit · settles at 50% · £950.00 to
 * the freelancer · on 30 Nov, 06:00 UTC", every figure `tabular-nums`. The payee inside the window gets
 * one sentence and a text **Contest** (the dispute line's opener, `TicketDisputeLine`), which opens the
 * contest dialog; a contested window with its case on screen offers **View dispute**. Never a box.
 */
export interface TicketFairExitLineProps {
	state: FairExitState;
	/** Open the contest dialog; drawn only while the reader may contest. */
	onContest: () => void;
	/** Open the window's dispute as the ticket's next frame; absent where the host renders none. */
	onDispute?: () => void;
}

export function TicketFairExitLine(props: TicketFairExitLineProps): JSX.Element {
	const { state } = props;
	const invitation = contestInvitation(state);
	return (
		<div class="tkv-fexit">
			<div class="tkv-fexit__status">
				<Tag
					value={FAIR_EXIT_STATUS_LABEL[state.status]}
					severity={STATUS_SEVERITY[state.status]}
					variant="subtle"
					rounded
				/>
				<MetaLine class="tkv-fexit__facts" items={fairExitWindowFacts(state)} />
			</div>
			{invitation
				? (
					<p class="tkv-fexit__invite">
						<span class="tkv-fexit__invite-text">{invitation}</span>
						<Button
							label="Contest"
							severity="secondary"
							variant="text"
							size="sm"
							onClick={props.onContest}
						/>
					</p>
				)
				: null}
			{state.status === "contested" && state.disputeId && props.onDispute
				? (
					<p class="tkv-fexit__invite">
						<Button
							label="View dispute"
							severity="secondary"
							variant="text"
							size="sm"
							onClick={props.onDispute}
						/>
					</p>
				)
				: null}
		</div>
	);
}
