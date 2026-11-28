import { asAuthenticatedContext } from "@projective/types/auth";
import { engagementArchetype } from "@projective/types/projects";
import { readActor, type SessionContext } from "@web/utils/api-session.ts";
import { resolveProjectDetail } from "./detail-ssr.ts";
import { isTaskDetail } from "./task-project.ts";
import { isTicketSlug, readTicketParam, withTicketParam } from "./ticket-link.ts";
import { type LaneTypeView, roomKindOf, typeAbsentViewTarget } from "./view-sets.ts";

// #region The answer
/**
 * The `303` both guards answer with. A well-formed `?tkv=` rides along: a ticket is addressed on
 * whatever page the viewer is on (ROUTING.md), so a link that named a view this type lacks still
 * opens its ticket on the page it lands on. Every other parameter belonged to the view it was sent
 * away from, and is dropped with it.
 */
function seeOther(destination: string, req: Request): Response {
	const tkv = readTicketParam(new URL(req.url).search);
	const location = tkv !== null && isTicketSlug(tkv)
		? withTicketParam(destination, tkv)
		: destination;
	return new Response(null, { status: 303, headers: { location } });
}
// #endregion

// #region A Task's timeline and calendar
/**
 * The redirect for a view a Task does not have — `timeline` or `calendar` (`TASK_ABSENT_VIEWS`) — or
 * `null` when the engagement is not a Task and the view should render.
 *
 * The tab and the view link that lead to these views are absent on a Task, so arriving here is a typed
 * address, an old bookmark, or a link minted before the engagement became a Task (its type can change
 * in settings). A 404 would be a dead end beside a perfectly good destination, so the answer is the page
 * the view would have been a view OF — the engagement for a project-level view, the room for a
 * channel-level one. `303`, because that answer is a different resource reached with `GET`, and because
 * a Task converted back to a pipeline has these views again, so the redirect must not be cached as
 * permanent.
 *
 * Server-only (it reaches `@server/services` through {@link resolveProjectDetail}), and returned from
 * `define.handlers` by each route rather than from its page component: a `Response` returned by a
 * `define.page` component is dead code (root CLAUDE.md §8 Decision #61). A slug that resolves to
 * nothing is left to the route, which already renders its own miss.
 */
export async function taskAbsentViewRedirect(
	ctx: SessionContext,
	projectSlug: string,
	destination: string,
): Promise<Response | null> {
	const { detail } = await resolveProjectDetail(
		projectSlug,
		asAuthenticatedContext(ctx.state.userContext),
		readActor(ctx),
	);
	if (!detail || !isTaskDetail(detail)) return null;
	return seeOther(destination, ctx.req);
}
// #endregion

// #region A view the type does not answer
/** Where a guarded view sits: the engagement's lane, or the room its `[channelId]` segment names. */
export type TypeAbsentScope = "project" | { channelId: string };

/**
 * The redirect for a view the engagement's TYPE does not answer, or `null` when it renders (Decision
 * #338, ruling P7; audit D11). Asked of the same table the header and the lane draw from
 * (`view-sets.ts`: `CHANNEL_TAB_MATRIX` per room, `LANE_VIEW_MATRIX` per lane), so a view the header
 * leaves out cannot be reached by typing its address:
 *
 *   - `/board` on anything but a pipeline → the engagement;
 *   - a room's `tasks` (a Task's discussion, a one-off's stage, any discussion or other room) → the
 *     room;
 *   - a room's `calendar` → the room, since no tab set carries Calendar;
 *   - `/submissions/*` and a room's `submissions/*` on a session → the engagement, the room.
 *
 * It reads the TYPE only, never the seat: the role gates are the read's (RLS and the participant
 * filter), so every viewer gets the same answer. `303`, never cached, for the reasons
 * {@link taskAbsentViewRedirect} gives; returned from `define.handlers` (Decision #61). A slug that
 * resolves to nothing is left to the route's own miss, and a ref that names no room never gets here
 * (`[channelId]/_middleware.ts` answers it first).
 */
export async function typeAbsentViewRedirect(
	ctx: SessionContext,
	projectSlug: string,
	view: LaneTypeView,
	scope: "project",
): Promise<Response | null>;
export async function typeAbsentViewRedirect(
	ctx: SessionContext,
	projectSlug: string,
	view: string,
	scope: { channelId: string },
): Promise<Response | null>;
export async function typeAbsentViewRedirect(
	ctx: SessionContext,
	projectSlug: string,
	view: string,
	scope: TypeAbsentScope,
): Promise<Response | null> {
	const { detail } = await resolveProjectDetail(
		projectSlug,
		asAuthenticatedContext(ctx.state.userContext),
		readActor(ctx),
	);
	if (!detail) return null;
	const archetype = engagementArchetype(detail.format, detail.structure);
	const target = scope === "project"
		? typeAbsentViewTarget(archetype, projectSlug, {
			kind: "project",
			view: view as LaneTypeView,
		})
		: typeAbsentViewTarget(archetype, projectSlug, {
			kind: "channel",
			view,
			ref: scope.channelId,
			room: roomKindOf(detail, scope.channelId),
		});
	return target === null ? null : seeOther(target, ctx.req);
}
// #endregion
