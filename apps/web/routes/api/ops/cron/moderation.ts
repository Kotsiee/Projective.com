import { define } from "@web/utils/state.ts";
import { serviceResponse } from "@web/utils/service-response.ts";
import { ModerationBackendService } from "@server/services/moderation/ModerationBackendService.ts";

/**
 * `POST /api/ops/cron/moderation?limit=100` — the scheduler's entry point for Tier 3 (job
 * `moderation-drain`, every minute; T&S SN6, EPI §6.2): the safety node's Presidio scores each queued
 * protected-phase message and its sender's fragmentation window, and leakage over the review threshold
 * files one automated finding for a reviewer (`ModerationBackendService.drainQueue`). With
 * `MODERATION_BACKEND_LIVE` off or the node unconfigured it leases nothing and answers `skipped`.
 *
 * Authenticated by `MODERATION_CRON_SECRET` (≥ 32 characters), compared in constant time; anything
 * else is a 404, as the other cron routes. The body is ignored. Safe to call as often as the scheduler
 * likes: a leased row is scored once, and a pending finding is never filed twice.
 */
export const handler = define.handlers({
	async POST(ctx) {
		if (!ModerationBackendService.isCronAuthorised(ctx.req.headers.get("authorization"))) {
			return new Response(null, { status: 404 });
		}
		const limit = Math.min(
			Math.max(Number(ctx.url.searchParams.get("limit") ?? "100") || 100, 1),
			500,
		);
		return serviceResponse(await ModerationBackendService.drainQueue(limit));
	},
});
