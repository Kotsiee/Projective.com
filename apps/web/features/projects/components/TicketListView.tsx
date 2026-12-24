import type { JSX } from "preact";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import type { BoardCard } from "../types/projects-types.ts";
import { asksToFund } from "../core/funding-ui.ts";
import { priorityLabel, statusLabel, statusTone } from "../core/board-model.ts";
import { ticketMoney } from "../core/ticket-view.ts";

/**
 * TicketListView — the flat List presentation of the board (the footer's Kanban⁄List switch). A dense,
 * scannable table of the filtered tickets: title (+ the Draft gate), the column/lane, assignee,
 * priority, budget, and last update. A row opens the ticket modal. Token-only, §B.4 (rows separated by a
 * single hairline, no boxes).
 */
export interface TicketListViewProps {
	cards: BoardCard[];
	/** Resolve a card's current lane/column title for the active view. */
	laneOf: (card: BoardCard) => string;
	onOpen: (card: BoardCard) => void;
	/** Whether the reader pays for the tickets, so each price carries the service fee. */
	payer: boolean;
}

export function TicketListView({ cards, laneOf, onOpen, payer }: TicketListViewProps): JSX.Element {
	const mask = useMaskFigures();
	if (cards.length === 0) {
		return (
			<div class="brd-empty" role="status">
				<p class="brd-empty__title">No tickets here</p>
				<p class="brd-empty__note">No tickets match the current search and filters.</p>
			</div>
		);
	}
	return (
		<div class="brd-list" role="table" aria-label="Tickets">
			<div class="brd-list__row brd-list__row--head" role="row">
				<span class="brd-list__cell" role="columnheader">Ticket</span>
				<span class="brd-list__cell" role="columnheader">Lane</span>
				<span class="brd-list__cell" role="columnheader">Status</span>
				<span class="brd-list__cell" role="columnheader">Assignee</span>
				<span class="brd-list__cell" role="columnheader">Priority</span>
				<span class="brd-list__cell brd-list__cell--num" role="columnheader">Budget</span>
				<span class="brd-list__cell" role="columnheader">Updated</span>
			</div>
			{cards.map((c) => (
				<button
					key={c.id}
					type="button"
					class="brd-list__row"
					// HTML allows no such role on a button, so Preact's types refuse it (Decision #773 flag (a)).
					role={"row" as never}
					onClick={() => onOpen(c)}
				>
					<span class="brd-list__cell brd-list__title" role="cell">
						<span class="brd-list__name">{c.title}</span>
						{!c.hasDescription
							? <span class="brd-list__draft" aria-label="Draft — needs a description">Draft</span>
							: null}
					</span>
					<span class="brd-list__cell brd-list__lane" role="cell">{laneOf(c)}</span>
					<span class="brd-list__cell" role="cell">
						<span class="brd-list__status" data-tone={statusTone(c.status)}>
							{statusLabel(c.status)}
						</span>
					</span>
					<span class="brd-list__cell" role="cell">{c.assignee?.name ?? "—"}</span>
					<span class="brd-list__cell brd-list__prio" role="cell">{priorityLabel(c.priority)}</span>
					<span class="brd-list__cell brd-list__cell--num" role="cell">
						{mask(ticketMoney(c, payer).totalLabel ?? "—")}
						{c.funding && asksToFund(c.funding)
							? <span class="brd-list__pay">Needs funding</span>
							: null}
					</span>
					<span class="brd-list__cell brd-list__date" role="cell">{c.dateLabel}</span>
				</button>
			))}
		</div>
	);
}
