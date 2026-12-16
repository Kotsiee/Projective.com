import { HttpError } from "@projective/render";
import { ProjectBackendService } from "@server/services/projects/ProjectBackendService.ts";
import type { SubmissionListPage } from "../types/projects-types.ts";
import type { ReadActor } from "@server/services/read-actor.ts";
import { SubmissionListParamsSchema } from "@projective/types/projects";
import { once } from "@web/utils/request-memo.ts";

/**
 * submissions-ssr — the server-only bootstrap for the Submissions explorer's first paint. Calls the fat
 * {@link ProjectBackendService.submissions} directly (no HTTP hop) so the explorer ships its first page
 * of files + the navigation tree + the breadcrumb trail in the initial byte; the island then refines /
 * navigates via the thin {@link SubmissionsService}. The `path` is the catch-all route's trailing
 * segments, so a deep-linked tree node (or a hard refresh on one) resolves to the right initial scope.
 * Mirrors {@link resolveFilePage}. Never imported by an island.
 *
 * ## The address (Decision #338, ruling P7; audit D14, §3.1)
 *
 * `/projects/{prj-…}/submissions/{stg-…}/{handle}/{number}` in project scope and
 * `/projects/{prj-…}/{room}/submissions/{handle}/{number}` in a stage room. Both routes read it with
 * the one parser here ({@link submissionAddressOf}): the decoded segments after the route's own,
 * validated with `SubmissionListParamsSchema` at the trust boundary, which refuses a uuid segment
 * (#88). A segment that names nothing makes the read `null`, and the route answers 404
 * ({@link assertSubmissionPage}) rather than showing a shorter path.
 */
export interface SubmissionBootstrap {
	page: SubmissionListPage | null;
}

/** The decoded segments after the first `skip` of a pathname. */
export function pathSegmentsAfter(url: URL, skip: number): string[] {
	return url.pathname.split("/").filter(Boolean).slice(skip).map((segment) => {
		try {
			return decodeURIComponent(segment);
		} catch {
			return segment;
		}
	});
}

/**
 * The submissions address a page URL carries, as the read takes it, or `null` when it is not one (a
 * uuid segment, an over-long or over-deep path). The project route's segments follow
 * `projects/{slug}/submissions`, a room's follow `projects/{slug}/{room}/submissions`.
 */
export function submissionAddressOf(
	url: URL,
	projectId: string,
	channelId: string | null,
): { projectId: string; channelId: string | null; path: string[] } | null {
	const path = pathSegmentsAfter(url, channelId === null ? 3 : 4);
	const parsed = SubmissionListParamsSchema.safeParse({
		projectId,
		channelId,
		path: path.length > 0 ? path : undefined,
	});
	if (!parsed.success) return null;
	return { projectId, channelId, path: parsed.data.path ?? [] };
}

/**
 * Resolve the initial submissions page. `channelId` unset → project scope (Stages as tree roots);
 * `path` selects the initial tree node (segment chain), `[]`/undefined = the scope root.
 */
export async function resolveSubmissionPage(
	projectId: string,
	actor: ReadActor,
	channelId?: string | null,
	path?: string[],
): Promise<SubmissionBootstrap> {
	const res = await ProjectBackendService.submissions({
		projectId,
		channelId: channelId ?? null,
		path: path && path.length > 0 ? path : undefined,
	}, actor);
	return { page: res.ok && res.data ? res.data.page : null };
}

/**
 * {@link resolveSubmissionPage}, read once per request: the route and the header band slot both ask
 * (Decision #317 — the band titles the node the body shows), through the shared request memo.
 */
export function resolveSubmissionPageOnce(
	url: URL,
	projectId: string,
	actor: ReadActor,
	channelId?: string | null,
	path?: string[],
): Promise<SubmissionBootstrap> {
	const key = `submissions|page|${projectId}|${channelId ?? ""}|${
		(path ?? []).join("/")
	}|${actor.userId}|${actor.contextId}`;
	return once(url, key, () => resolveSubmissionPage(projectId, actor, channelId, path));
}

/**
 * The page a submissions URL addresses, read once per request; `{ page: null }` when the URL is not a
 * submissions address at all.
 */
export function submissionPageAt(
	url: URL,
	actor: ReadActor,
	projectId: string,
	channelId: string | null,
): Promise<SubmissionBootstrap> {
	const address = submissionAddressOf(url, projectId, channelId);
	if (!address) return Promise.resolve({ page: null });
	return resolveSubmissionPageOnce(url, projectId, actor, channelId, address.path);
}

/**
 * The route handler's guard: a 404 (`HttpError`, from `define.handlers`, #61) unless the address
 * resolves whole — a uuid segment, a segment naming nothing, or an engagement the viewer cannot read.
 */
export async function assertSubmissionPage(
	url: URL,
	actor: ReadActor,
	projectId: string,
	channelId: string | null,
): Promise<void> {
	const { page } = await submissionPageAt(url, actor, projectId, channelId);
	if (!page) throw new HttpError(404);
}

/**
 * The title of the ticket this project was spun off from, when the viewer is its client and may read
 * the pipeline (Decision #679): what offers "Copy to ticket" on an accepted submission. `null` for a
 * project that is not ticket-linked, for a freelancer, and on any refusal. It only gates the control;
 * `projects.copy_deliverables_to_source` decides.
 */
export async function copyBackTicketOf(
	actor: ReadActor,
	projectId: string,
	page: SubmissionListPage | null,
): Promise<string | null> {
	if (!page?.viewerIsClient) return null;
	const res = await ProjectBackendService.provenance(projectId, actor);
	return res.ok ? res.data?.ticket?.title ?? null : null;
}
