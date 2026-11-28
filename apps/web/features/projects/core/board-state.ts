import { signal } from "@preact/signals";
import type { BoardQuery, BoardView, BoardViewMode } from "@projective/types/projects";

/**
 * Board view-state — the cross-island bridge between the middle-nav footer band (the
 * `BoardViewControlRig` island: view switchers + Create Ticket / Create Stage / Checkout) and the board
 * body (the `ProjectBoard` island, which owns the Kanban/List surface + the modals). They are separate
 * hydration boundaries, so — exactly like the File Explorer's footer↔body `zoom` and the Submissions
 * footer↔modal `reviewOpen` — they coordinate through these module-level signals: the footer publishes
 * intents (open a modal, switch a view) and reads the body's published capabilities; the body reacts,
 * and is the one writer of the board's address.
 * Create stage is the exception: its popover stands on the rig's own button and writes through
 * `BoardService`, whose announcement (`stage-events.ts`) is what the body hears. Reset on unmount so a
 * later navigation starts clean.
 */

// #region View toggles (addressed: `?view=` · `?group=`)
export type { BoardViewMode };

/**
 * The surface the viewer switched to on this page, or `null` until they switch: the address
 * (`?view=`, parsed by the server into each island's `query` prop) names it until then, so the
 * first paint, the hydration and the rig all render exactly what the URL says (Decision #338,
 * ruling P7). Read through {@link viewModeOf}, never directly.
 */
export const boardViewMode = signal<BoardViewMode | null>(null);
/** The project board's column grouping the viewer switched to (`?group=`), or `null` until then. */
export const boardGrouping = signal<BoardView | null>(null);

/** The board surface now: the viewer's switch, else the address, else Kanban. */
export function viewModeOf(query: BoardQuery): BoardViewMode {
	return boardViewMode.value ?? query.view ?? "kanban";
}
/** The project board's columns now: the viewer's switch, else the address, else the Stages. */
export function groupingOf(query: BoardQuery): BoardView {
	return boardGrouping.value ?? query.group ?? "stages";
}

/** Switch the surface; the board island writes it into the address (`history.replaceState`). */
export function setBoardViewMode(mode: BoardViewMode): void {
	boardViewMode.value = mode;
}
/** Switch the project board's columns; the board island writes it into the address. */
export function setBoardGrouping(view: BoardView): void {
	boardGrouping.value = view;
}
// #endregion

// #region Footer → body intents
/** Open the ticket-creation modal (footer Create Ticket). Consumed + reset by the body. */
export const createTicketOpen = signal<boolean>(false);
/** Trigger the basket checkout flow (footer Checkout Tickets). Consumed + reset by the body. */
export const checkoutOpen = signal<boolean>(false);

export function requestCreateTicket(): void {
	createTicketOpen.value = true;
}
export function requestCheckout(): void {
	checkoutOpen.value = true;
}
// #endregion

// #region Body → footer capabilities
/**
 * What the footer needs to know to render the right controls, published by the body as its state
 * resolves — including on every Dev Context Switcher change, so a persona flip moves the footer and
 * the board together instead of leaving the rig offering an action the body would refuse.
 */
export interface BoardCaps {
	/** The acting user is the client — gates Create Ticket / Checkout. */
	isClient: boolean;
	/**
	 * May add a stage (`BoardAccess.canAddStage`, Decision #421): the client on a client project, the
	 * seated freelancer on a service. Gates Create Stage on its own, so a freelancer can hold it.
	 */
	canAddStage: boolean;
	/** The project pipeline board (vs a stage-level Tasks board) — gates the Stages/Status toggle + Create Stage. */
	isProjectBoard: boolean;
	/** Number of draft/unpurchased tickets in the basket (drives Add to Basket ⁄ Checkout + the count). */
	basketCount: number;
	/**
	 * Whether this engagement has tickets at all. A session is booked rather than ticketed, so the
	 * create actions are absent because there is no such thing here — a different fact from "you may
	 * not", and the rig states it rather than silently dropping the controls.
	 */
	hasTickets: boolean;
	/** The project's route slug — what the rig's Create stage popover writes to. */
	projectId: string;
	/**
	 * The currency a stage's rate is typed in; `null` withholds the rate — a personal project carries
	 * no money (Decision #192).
	 */
	stageCurrency: string | null;
}

const EMPTY_CAPS: BoardCaps = {
	isClient: false,
	canAddStage: false,
	isProjectBoard: true,
	basketCount: 0,
	hasTickets: true,
	projectId: "",
	stageCurrency: null,
};

export const boardCaps = signal<BoardCaps>(EMPTY_CAPS);

export function publishBoardCaps(caps: BoardCaps): void {
	boardCaps.value = caps;
}

/** Reset every footer↔body signal (the body calls this on unmount). */
export function resetBoardState(): void {
	createTicketOpen.value = false;
	checkoutOpen.value = false;
	boardCaps.value = EMPTY_CAPS;
	boardViewMode.value = null;
	boardGrouping.value = null;
}
// #endregion
