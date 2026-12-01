import { getUserClient } from "../../core/supabase.ts";
import {
	type BoardMoveTargets,
	boardMoveTargets,
	dueDateAgreementOpen,
	type TicketMoveViewer,
	type TicketStatus,
} from "@projective/types/projects";

/**
 * live-move-authority — who the acting viewer is to a project's tickets, as the database decides it
 * (PM-WP6; Decision #338, ruling P5 (e): a state-dependent rule reaches the client as a server flag).
 *
 * The four predicates `projects.fn_assert_ticket_move` asks, answered once per board read in the
 * viewer's own JWT: review authority (`projects.can_review_project`), a delegated ticket manager
 * (`projects.is_ticket_manager`), the client side that manages the project
 * (`projects.fn_business_actor_can(…, 'manage_projects')`) and an operator (`security.is_admin`). The
 * per-card half, whether the viewer is the ticket's assignee, is the card's own fact. Each answer only
 * gates what the board offers: an error reads `false`, and `move_ticket` asks the database again.
 */

/** {@link TicketMoveViewer} less the per-card assignee fact. */
export type ViewerMoveAuthority = Omit<TicketMoveViewer, "isAssignee">;

/** Nobody in particular: what a failed read degrades to. */
export const NO_MOVE_AUTHORITY: ViewerMoveAuthority = {
	isAdmin: false,
	isReviewer: false,
	isTicketManager: false,
	canManageProjects: false,
};

/** The viewer's four move predicates on one project, in their own JWT. */
export async function fetchViewerMoveAuthority(
	accessToken: string,
	projectId: string,
): Promise<ViewerMoveAuthority> {
	const client = getUserClient(accessToken);
	const projects = client.schema("projects");
	const yes = (r: { data: unknown; error: unknown }) => !r.error && r.data === true;
	try {
		const [review, manager, manages, admin] = await Promise.all([
			projects.rpc("can_review_project", { _project_id: projectId }),
			projects.rpc("is_ticket_manager", { _project_id: projectId }),
			projects.rpc("fn_business_actor_can", { p_project: projectId, p_cap: "manage_projects" }),
			client.schema("security").rpc("is_admin"),
		]);
		return {
			isReviewer: yes(review),
			isTicketManager: yes(manager),
			canManageProjects: yes(manages),
			isAdmin: yes(admin),
		};
	} catch {
		return NO_MOVE_AUTHORITY;
	}
}

/** A card's move flags for its viewer: `canMove` and {@link BoardMoveTargets}, from the pure rule. */
export function cardMoveFlags(
	ticket: { assigneeId: string | null; status: TicketStatus },
	viewerId: string,
	authority: ViewerMoveAuthority,
): { canMove: boolean; moveTargets: BoardMoveTargets } {
	const viewer: TicketMoveViewer = {
		...authority,
		isAssignee: ticket.assigneeId !== null && ticket.assigneeId === viewerId,
	};
	const moveTargets = boardMoveTargets(
		{ assigned: ticket.assigneeId !== null, status: ticket.status },
		viewer,
	);
	return {
		canMove: moveTargets.sameStage.length > 0 || moveTargets.otherStage.length > 0,
		moveTargets,
	};
}

/**
 * Whether the viewer may propose a new date for this ticket now (`projects.propose_ticket_due_date`'s
 * precondition, PM-WP6): it is claimed work, they are its assignee or the client side that manages the
 * project but not both (one person on both sides edits the date directly), and no proposal waits.
 */
export function canProposeDueDate(
	ticket: { assigneeId: string | null; status: TicketStatus; proposalWaiting: boolean },
	viewerId: string,
	authority: ViewerMoveAuthority,
): boolean {
	const assigned = ticket.assigneeId !== null;
	if (!dueDateAgreementOpen({ assigned, status: ticket.status }) || ticket.proposalWaiting) {
		return false;
	}
	const payee = assigned && ticket.assigneeId === viewerId;
	return payee !== authority.canManageProjects;
}

/**
 * Whether the viewer answers the proposal waiting on this ticket: the other side from whoever made it —
 * the client side that manages the project answers its freelancer, the freelancer answers the client
 * (`projects.answer_ticket_due_date`, #596 (c)).
 */
export function answersDueDateProposal(
	proposal: { proposedBy: string | null },
	ticket: { assigneeId: string | null },
	viewerId: string,
	authority: ViewerMoveAuthority,
): boolean {
	if (proposal.proposedBy === viewerId) return false;
	const byPayee = proposal.proposedBy !== null && proposal.proposedBy === ticket.assigneeId;
	const payee = ticket.assigneeId !== null && ticket.assigneeId === viewerId;
	return byPayee ? authority.canManageProjects && !payee : payee;
}
