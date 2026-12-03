import type { DiscoveryScore } from "@projective/types/explore";
import type { ReadActor } from "@server/services/read-actor.ts";
import {
	DiscoveryScoreBackendService,
	type DiscoveryScoreSubject,
} from "@server/services/explore/DiscoveryScoreBackendService.ts";

/** What a host page hands the score card: the answer, or the sentence for a failed read. */
export interface OwnScore {
	score: DiscoveryScore | null;
	/** Set only when the read failed for a reason the owner should see (`503`). */
	note: string | null;
}

/**
 * The owner's Discovery Score for a host page's first paint (Decision #675). Server-only. A refusal
 * (`401`, `403`) or a person with no seller profile renders no card at all; an outage renders the
 * card's own sentence in its place, so one failed read never takes the page down.
 */
export async function readOwnScore(
	actor: ReadActor,
	subject: DiscoveryScoreSubject,
): Promise<OwnScore> {
	const res = await DiscoveryScoreBackendService.forOwner(actor, subject);
	if (res.ok) return { score: res.data?.score ?? null, note: null };
	return { score: null, note: res.status === 503 ? res.message ?? null : null };
}
