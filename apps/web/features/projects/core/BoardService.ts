import { getProjects, postProjects } from "./api.ts";
import { announceStageCreated } from "./stage-events.ts";
import type {
	AssignTicket,
	BoardCard,
	BoardListParams,
	BoardPage,
	ClaimTicket,
	CommitTicket,
	CreatedStage,
	CreateStageInput,
	DeclineTicketPin,
	DeleteTicket,
	DeleteTicketResult,
	DueDateAction,
	MoveTicket,
	SetStageAssignmentMode,
	WorkloadReportAction,
} from "../types/projects-types.ts";
import type { ProjectsResult } from "../types/results.ts";

/**
 * BoardService — the dumb client service for the Kanban board. It builds the query string or the JSON
 * body and calls the transport helpers, returning a soft {@link ProjectsResult}; it never throws, so
 * the board island stays dumb (mirrors {@link FilesService}). The board loads its full card set once per
 * scope + grouping; search/priority/assignee filtering is applied client-side. A grouping switch
 * (Stages ⁄ Statuses) is the one refine that re-`list`s (different columns).
 *
 * Both writes answer with the card as the SERVER sees it, and that is the point of them: the board
 * moves optimistically, so the returned card is what the optimistic row is replaced BY — never merely
 * a signal that the optimistic row was right.
 */
export const BoardService = {
	list(params: BoardListParams): Promise<ProjectsResult<{ page: BoardPage }>> {
		const qs = new URLSearchParams({ projectId: params.projectId });
		if (params.channelId) qs.set("channelId", params.channelId);
		if (params.view) qs.set("view", params.view);
		if (params.query) qs.set("query", params.query);
		if (params.assignee) qs.set("assignee", params.assignee);
		if (params.priority) qs.set("priority", params.priority);
		return getProjects<{ page: BoardPage }>(`/api/projects/board?${qs.toString()}`);
	},

	/**
	 * One ticket by its `tkt-…` slug, with the board it belongs to — the `?tkv=` deep link's read.
	 *
	 * The whole board comes back beside the card because the modal cannot render from a card alone
	 * (it shows the engagement's stages, roster and sibling load), and the deep link is opened from
	 * pages that hold none of that.
	 */
	ticket(slug: string): Promise<ProjectsResult<{ page: BoardPage; card: BoardCard }>> {
		const qs = new URLSearchParams({ slug });
		return getProjects<{ page: BoardPage; card: BoardCard }>(`/api/projects/ticket?${qs}`);
	},

	/**
	 * Append a stage to the project — the one write behind "Create stage" on the Board, the Timeline,
	 * their footer rigs and the lane. Answers with the PERSISTED stage as the board projects it (its
	 * `stg-…` slug included); a success is announced with that stage, so the Board and the Timeline
	 * draw it and the lane's channel tree re-reads to show its room.
	 */
	async createStage(
		projectId: string,
		input: CreateStageInput,
	): Promise<ProjectsResult<CreatedStage>> {
		const res = await postProjects<CreatedStage>(
			`/api/projects/${encodeURIComponent(projectId)}/stages`,
			input,
		);
		if (res.ok && res.data) announceStageCreated(projectId, res.data.stage);
		return res;
	},

	/**
	 * Create or replace one ticket.
	 *
	 * The payload carries the client's optimistic `clientId` so the answer can be matched back to the
	 * row already on the board; the returned card carries the real server id, which is the only id
	 * anything may address the ticket by afterwards.
	 */
	commit(payload: CommitTicket): Promise<ProjectsResult<{ card: BoardCard }>> {
		return postProjects<{ card: BoardCard }>("/api/projects/board/ticket", payload);
	},

	/**
	 * Persist a board drag.
	 *
	 * The RESOLVED destination is sent — the target status and the stage it lands in — never a column
	 * id: which lane a card is drawn in is a rendering decision, and the server must not have to
	 * reverse-engineer a lifecycle transition out of one.
	 */
	move(payload: MoveTicket): Promise<ProjectsResult<{ card: BoardCard }>> {
		return postProjects<{ card: BoardCard }>("/api/projects/ticket/move", payload);
	},

	/**
	 * Self-claim an `open_pull` ticket. Not optimistic: the answer is the claimed card as the server
	 * holds it, or a refusal whose `details` may carry the payout gate's fix link.
	 */
	claim(payload: ClaimTicket): Promise<ProjectsResult<{ card: BoardCard }>> {
		return postProjects<{ card: BoardCard }>("/api/projects/ticket/claim", payload);
	},

	/**
	 * Delete one pristine ticket. Not optimistic: the board drops the card only once the server has
	 * deleted it, and a refusal (claimed, funded, submitted against, not the client) is said as is.
	 */
	remove(payload: DeleteTicket): Promise<ProjectsResult<DeleteTicketResult>> {
		return postProjects<DeleteTicketResult>("/api/projects/ticket/delete", payload);
	},

	/** Route one stage by open pull or by hand (Decision #547). Not optimistic. */
	setAssignmentMode(
		payload: SetStageAssignmentMode,
	): Promise<ProjectsResult<{ stageId: string; mode: SetStageAssignmentMode["mode"] }>> {
		return postProjects("/api/projects/stages/assignment-mode", payload);
	},

	/** Pin a manual stage's ticket to a live-seat holder; answers with the pinned card. Holds nothing. */
	assign(payload: AssignTicket): Promise<ProjectsResult<{ card: BoardCard }>> {
		return postProjects<{ card: BoardCard }>("/api/projects/ticket/assign", payload);
	},

	/** The pinned freelancer declines the pin; answers with the unpinned card. */
	declinePin(payload: DeclineTicketPin): Promise<ProjectsResult<{ card: BoardCard }>> {
		return postProjects<{ card: BoardCard }>("/api/projects/ticket/decline-pin", payload);
	},

	/**
	 * The workload report (PM-WP5a): the assignee files one (`action: "file"`), or a client reviewer
	 * answers it by raising the $W_i$ (`action: "answer"`). Answers with the card as the board now reads it.
	 */
	workloadReport(payload: WorkloadReportAction): Promise<ProjectsResult<{ card: BoardCard }>> {
		return postProjects<{ card: BoardCard }>("/api/projects/ticket/workload-report", payload);
	},

	/**
	 * A claimed ticket's due-date agreement (PM-WP6): either side proposes a date (`action: "propose"`)
	 * and the other accepts or declines it (`action: "answer"`). Answers with the card as the board now
	 * reads it.
	 */
	dueDate(payload: DueDateAction): Promise<ProjectsResult<{ card: BoardCard }>> {
		return postProjects<{ card: BoardCard }>("/api/projects/ticket/due-date", payload);
	},
};
