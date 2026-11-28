import { ProjectBackendService } from "@server/services/projects/ProjectBackendService.ts";
import {
	type BoardQuery,
	boardQuerySearch,
	type BoardScope,
	parseBoardQuery,
} from "@projective/types/projects";
import type { BoardPage, BoardView } from "../types/projects-types.ts";
import type { ReadActor } from "@server/services/read-actor.ts";
import type { SessionContext } from "@web/utils/api-session.ts";
import { typeAbsentViewRedirect } from "./task-view-guard.ts";

/**
 * board-ssr — the server-only bootstrap for the Kanban board's first paint. Calls the fat
 * {@link ProjectBackendService.board} directly (no HTTP hop) so the board ships its columns + cards in
 * the initial byte; the island then refines (search/filter, Stages⁄Status switch) via the thin
 * {@link BoardService}. Mirrors {@link resolveFilePage}. Never imported by an island. `channelId` set →
 * the stage-level Tasks board.
 */
export interface BoardBootstrap {
	page: BoardPage | null;
}

/** Resolve the initial board page. `channelId` set → the stage-level Tasks board. */
export async function resolveBoardPage(
	projectId: string,
	actor: ReadActor,
	channelId?: string | null,
	view?: BoardView,
): Promise<BoardBootstrap> {
	const res = await ProjectBackendService.board(
		{ projectId, channelId: channelId ?? null, view },
		actor,
	);
	return { page: res.ok && res.data ? res.data.page : null };
}

// #region The board routes' GET
/** What a board route's handler hands its page: the address, parsed and canonical. */
export interface BoardRouteData {
	query: BoardQuery;
}

/** The request a board route answers: the session, and the address it was asked at. */
export interface BoardRouteRequest extends SessionContext {
	url: URL;
}

/**
 * The GET of `/projects/[projectSlug]/board` (no `channelId`) and the stage Tasks board
 * `/projects/[projectSlug]/[channelId]/tasks`, shared so the two cannot disagree. In order:
 *
 *   1. A board the engagement's type does not answer is a `303` to the page it belongs to
 *      ({@link typeAbsentViewRedirect}): `/board` on a Task, a one-off or a session goes to the
 *      engagement; `tasks` in a room whose type lacks it (a Task's discussion, a one-off's stage)
 *      goes to the room.
 *   2. An address the board must correct (`parseBoardQuery`: an unknown view or sort, a padded
 *      search, a `dir` with no `sort`, a `group` on a stage board) is a `303` to its canonical form,
 *      keeping the params it does not name (`tkv`), so the island never repairs its own address.
 *   3. Otherwise the parsed query, which the page reads the board with and both islands render from.
 *
 * Returned from `define.handlers` by each route, never from its page (Decision #61).
 */
export async function boardRouteAnswer(
	ctx: BoardRouteRequest,
	projectSlug: string,
	channelId?: string,
): Promise<Response | BoardRouteData> {
	const away = channelId
		? await typeAbsentViewRedirect(ctx, projectSlug, "tasks", { channelId })
		: await typeAbsentViewRedirect(ctx, projectSlug, "board", "project");
	if (away) return away;

	const scope: BoardScope = channelId ? "channel" : "project";
	const { value, corrected } = parseBoardQuery(ctx.url.searchParams, scope);
	if (corrected) {
		const search = boardQuerySearch(value, ctx.url.searchParams);
		const location = `${ctx.url.pathname}${search ? `?${search}` : ""}`;
		return new Response(null, { status: 303, headers: { location } });
	}
	return { query: value };
}
// #endregion
