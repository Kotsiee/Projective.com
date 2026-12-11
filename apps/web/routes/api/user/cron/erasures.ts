import { define } from "@web/utils/state.ts";
import { serviceResponse } from "@web/utils/service-response.ts";
import { AccountLifecycleBackendService } from "@server/services/user/AccountLifecycleBackendService.ts";

/**
 * `POST /api/user/cron/erasures` — the scheduler's entry point for scheduled erasures: runs every
 * `org.deletion_requests` row that has come due (`security.purge_due_account_deletions`), then deletes
 * the stored bytes of the files those erasures let go (`security.claim_erased_objects`, ERA1) and takes
 * the name out of each confirmed file's path (`security.scrub_erased_paths`, PRD-C39), then revokes at
 * their providers the grants of the connections those erasures deleted
 * (`security.claim_erased_grants`, PRD-C38), then copies the erasure tombstones to the external bucket
 * (`ERASURE_TOMBSTONE_*`, ERA4). Answers `ErasureSweepReport`: `{ completed, files: { purged, failed },
 * grants: { revoked, closed, pending }, tombstones: { exported, pending } }`.
 *
 * Authenticated by a bearer token (`ACCOUNT_CRON_SECRET`, ≥ 32 characters), compared in constant
 * time; anything else is a 404, as the deposits cron. Safe to call as often as the scheduler likes: a
 * request completes once, one whose blockers came back is deferred, not forced, and a file whose bytes
 * Storage did not confirm gone is handed back for the next run.
 */
export const handler = define.handlers({
	async POST(ctx) {
		if (!AccountLifecycleBackendService.isCronAuthorised(ctx.req.headers.get("authorization"))) {
			return new Response(null, { status: 404 });
		}
		const limit = Math.min(
			Math.max(Number(ctx.url.searchParams.get("limit") ?? "100") || 100, 1),
			500,
		);
		return serviceResponse(await AccountLifecycleBackendService.sweepDue(limit));
	},
});
