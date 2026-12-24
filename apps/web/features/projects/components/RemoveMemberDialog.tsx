import type { JSX } from "preact";
import type { Signal } from "@preact/signals";
import { ConfirmDialog } from "@projective/ui/feedback";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import type { ProjectMemberRow, RemovalPreview } from "../types/projects-types.ts";
import { removalNotices, removalTouchesMoney } from "../types/projects-types.ts";
import { roleMeta } from "../core/member-model.ts";
import { REMOVAL_RECOURSE, removalLines } from "../core/removal-preview-model.ts";

/**
 * RemoveMemberDialog — the confirmation a client sees before an active participant is removed from
 * the project, or unassigned from one stage.
 *
 * The money follows the work (PRODUCT_SPEC §Freelancer Removal Mid-Ticket; Decision #338, ruling P2 (a);
 * PM-WP4b). Each ticket's outcome is the server's preview (`projects.preview_remove_project_member`, the
 * plan the door applies): refunded in full where work had not started, settled at its Fair Exit floor
 * where it had, with the figures. Without a preview (still loading, or the stub path) the dialog states
 * the rule from the row's server-counted `impact` (`removalNotices`), so it says something true in the
 * quiet case too. A ticket in a dispute holds the removal back: its line says so, and the door refuses
 * (PD409) with its reason. The accept button carries `danger` severity because a removal is
 * irreversible for the seat.
 */
export interface RemoveMemberDialogProps {
	visible: Signal<boolean>;
	/** The row being removed, or `null` while the dialog is closed. */
	member: ProjectMemberRow | null;
	/** The stage name when the removal is stage-scoped (unassign), or `null` for the whole project. */
	stageName: string | null;
	/** The server's per-ticket preview, or `null` until it arrives. */
	preview?: RemovalPreview | null;
	onAccept: () => void;
	onReject: () => void;
}

export function RemoveMemberDialog(props: RemoveMemberDialogProps): JSX.Element {
	const { member, stageName } = props;
	const mask = useMaskFigures();
	const name = member?.party.name ?? "this member";
	const role = member ? roleMeta(member.role).label : "";
	const lines = removalLines(props.preview ?? null);
	const notices = lines.length > 0 ? [] : removalNotices(member?.impact);
	const money = lines.length > 0 || removalTouchesMoney(member?.impact);
	const scopeLine = stageName
		? `Unassign ${name} (${role}) from ${stageName}? They keep any other stage they hold, and lose access to this one.`
		: `Remove ${name}${
			role ? ` (${role})` : ""
		} from this project? They lose access to every channel and stage.`;

	return (
		<ConfirmDialog
			visible={props.visible}
			header={stageName ? "Unassign from stage" : "Remove member"}
			message={
				<div class="mem-remove">
					<p class="mem-remove__lead">{scopeLine}</p>
					<p class="mem-remove__label" data-money={money ? "true" : undefined}>
						{money ? "What happens to their work" : "Before you confirm"}
					</p>
					{lines.length > 0
						? (
							<ul class="mem-remove__notices">
								{lines.map((line) => (
									<li key={line.key} class="mem-remove__ticket">
										<span class="mem-remove__ticket-title">{line.title}</span>
										<span class="mem-remove__ticket-detail">{mask(line.detail)}</span>
									</li>
								))}
							</ul>
						)
						: (
							<ul class="mem-remove__notices">
								{notices.map((line) => <li key={line}>{line}</li>)}
							</ul>
						)}
					{money ? <p class="mem-remove__recourse">{REMOVAL_RECOURSE}</p> : null}
				</div>
			}
			acceptLabel={stageName ? "Unassign" : "Remove"}
			rejectLabel="Keep them"
			acceptSeverity="danger"
			onAccept={props.onAccept}
			onReject={props.onReject}
		/>
	);
}
