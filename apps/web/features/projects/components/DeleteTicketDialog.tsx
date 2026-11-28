import type { JSX } from "preact";
import type { Signal } from "@preact/signals";
import { ConfirmDialog } from "@projective/ui/feedback";
import { ticketDeleteCopy, type TicketDeleteMode } from "../core/ticket-delete-model.ts";

/**
 * DeleteTicketDialog — the confirmation before a client deletes or archives a ticket, from the board's
 * right-click menu or the ticket view's menu (PRODUCT_SPEC §Deletion Protocol; PM-WP4b).
 *
 * `delete`: nothing has happened to the ticket, so it and its brief go for good and no money moves.
 * `archive`: it was claimed, funded or submitted against, so it leaves the board and its history stays;
 * the money follows the work (refunded in full before work started, its Fair Exit floor after the
 * contest window once it is in progress), and a client who wants to pay more ends it under Fair Exit
 * first. The words are `ticketDeleteCopy`'s; the door decides and reports what moved.
 */
export interface DeleteTicketDialogProps {
	visible: Signal<boolean>;
	/** The ticket's title, or `null` while the dialog is closed. */
	title: string | null;
	/** What Delete does to this ticket (`ticketDeleteMode`). */
	mode: TicketDeleteMode;
	onAccept: () => void;
}

export function DeleteTicketDialog(props: DeleteTicketDialogProps): JSX.Element {
	const copy = ticketDeleteCopy(props.mode, props.title);
	return (
		<ConfirmDialog
			visible={props.visible}
			header={copy.header}
			message={copy.money.length === 0 ? copy.lead : (
				<div class="tkt-delete">
					<p class="tkt-delete__lead">{copy.lead}</p>
					<p class="tkt-delete__label">What happens to its money</p>
					<ul class="tkt-delete__rules">
						{copy.money.map((line) => <li key={line}>{line}</li>)}
					</ul>
				</div>
			)}
			acceptLabel={copy.accept}
			rejectLabel={copy.reject}
			acceptSeverity="danger"
			onAccept={props.onAccept}
		/>
	);
}
