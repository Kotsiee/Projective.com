import type { JSX } from "preact";
import type { Signal } from "@preact/signals";
import { Dialog } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { useIsMobile } from "@projective/ui/hooks";
import { STAGE_ARCHIVE_MESSAGE, STAGE_ARCHIVE_MONEY } from "../../types/projects-types.ts";

/**
 * StageLockedDialog — the confirmation before Remove archives a stage with work or money on it
 * (Decision #338, ruling P2 (b); PROJECTS ST2, Decision #553; PM-WP4b). A touched stage is never deleted:
 * it is archived, and each ticket on it settles as a deleted ticket does — refunded before work
 * started, its Fair Exit floor after the contest window — so the dialog states that rule before
 * `projects.delete_stage` acts. A bottom sheet on a phone.
 */
export interface StageLockedDialogProps {
	visible: Signal<boolean>;
	/** The stage's name, or its item label ("stage", "milestone", "session") when it has none. */
	name: string;
	/** Whether the archive is on its way to the server. */
	busy?: boolean;
	/** Archive it — `archiveSetupStage`. */
	onArchive: () => void;
}

export function StageLockedDialog(props: StageLockedDialogProps): JSX.Element {
	const mobile = useIsMobile();
	return (
		<Dialog
			visible={props.visible}
			position={mobile ? "bottom" : "center"}
			header={`Archive ${props.name}?`}
			width="min(32rem, calc(100vw - 2rem))"
			footer={
				<>
					<Button
						label="Keep it"
						severity="secondary"
						variant="text"
						onClick={() => (props.visible.value = false)}
					/>
					<Button
						label="Archive and settle"
						severity="danger"
						loading={props.busy === true}
						onClick={props.onArchive}
					/>
				</>
			}
		>
			<div class="setup-archive">
				<p class="setup-archive__lead">{STAGE_ARCHIVE_MESSAGE}</p>
				<p class="setup-archive__label">What happens to its money</p>
				<ul class="setup-archive__rules">
					{STAGE_ARCHIVE_MONEY.map((line) => <li key={line}>{line}</li>)}
				</ul>
			</div>
		</Dialog>
	);
}
