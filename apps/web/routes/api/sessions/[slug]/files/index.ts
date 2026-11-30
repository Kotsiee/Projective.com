import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { defineReadRoute } from "@web/utils/read-endpoint.ts";
import { toProjectsBody } from "@features/projects/core/respond.ts";
import { SessionBackendService } from "@server/services/sessions/SessionBackendService.ts";
import type { SessionFiles } from "@projective/types/projects";

/**
 * `GET | HEAD | OPTIONS /api/sessions/[slug]/files` — a session engagement's plan files for the viewer
 * (MARKETPLACE SC12, Decision #638): a seat-holder's files with whether each is open and when a timed
 * one opens, or the host's sittings that hold a Manual file and whether each was revealed. `files: null`
 * for anyone else. Every policy is judged by `projects.session_files` at request time.
 */
export const handler = define.handlers(
	defineReadRoute<{ files: SessionFiles | null }>({
		resolve: (ctx) => SessionBackendService.files(ctx.params.slug, readActor(ctx)),
		toBody: toProjectsBody,
	}),
);
