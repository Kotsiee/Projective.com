import { define } from "@web/utils/state.ts";
import { toFilesResponse } from "@features/files/core/respond.ts";
import { IntegrationsBackendService } from "@server/services/integrations/IntegrationsBackendService.ts";
import { VaultRotationBackendService } from "@server/services/integrations/VaultRotationBackendService.ts";

/**
 * `POST /api/integrations/cron/rewrap` — the scheduler's entry point for the token vault's key
 * rotation: every row still sealed under another key is re-sealed under the active `ENCRYPTION_KEY`,
 * under the refresh lease ({@link VaultRotationBackendService.rewrapDue}; OPERATIONS CFG2, PRD-H2).
 * Registered as the job `integrations-rewrap-secrets`; the answer carries the census the rotation
 * runbook reads (SYSTEM_ARCHITECTURE.md §The token vault).
 *
 * Authenticated by a bearer token (`INTEGRATIONS_CRON_SECRET`, ≥ 32 characters), compared in constant
 * time; anything else is a 404, as the other cron routes. The body is ignored.
 */
export const handler = define.handlers({
	async POST(ctx) {
		if (!IntegrationsBackendService.isCronAuthorised(ctx.req.headers.get("authorization"))) {
			return new Response(null, { status: 404 });
		}
		const limit = Math.min(
			Math.max(Number(ctx.url.searchParams.get("limit") ?? "100") || 100, 1),
			500,
		);
		return toFilesResponse(await VaultRotationBackendService.rewrapDue(limit));
	},
});
