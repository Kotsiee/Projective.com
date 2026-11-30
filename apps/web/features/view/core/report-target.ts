import type { EntityView } from "@projective/types/explore";
import type { ReadActor } from "@server/services/read-actor.ts";
import {
	ReportsBackendService,
	type ReportTarget,
} from "@server/services/moderation/ReportsBackendService.ts";

/**
 * The Report entry a `/view` page's item offers this viewer (T&S R2, Decision #635), joined per
 * request beside the reviews' viewer actions: the page itself is the shared anonymous read, and who
 * may report it is the viewer's. `ReportsBackendService.viewTarget` reads the item under their own
 * JWT and compares its author there, so only the subject comes back. Null for a guest, an article,
 * the viewer's own item, or a read that failed.
 */
export async function reportTargetFor(
	view: EntityView | undefined,
	actor: ReadActor,
): Promise<ReportTarget | null> {
	if (!view || !actor.userId) return null;
	const result = await ReportsBackendService.viewTarget(view.item.id, actor);
	return result.ok ? result.data ?? null : null;
}
