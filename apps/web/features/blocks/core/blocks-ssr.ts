import { BlocksBackendService } from "@server/services/user/BlocksBackendService.ts";
import type { ReadActor } from "@server/services/read-actor.ts";
import type { ProfileBlockFacts } from "../types/blocks-types.ts";

export type { ProfileBlockFacts };

/**
 * The block facts for a signed-in visitor of another PERSON's profile, or `null` where no Block control
 * renders: a guest, the owner, and a team's or business's page (no person behind it to block).
 */
export async function resolveProfileBlock(
	actor: ReadActor,
	profile: { userId?: string | null; handle: string; name: string },
): Promise<ProfileBlockFacts | null> {
	const userId = profile.userId || null;
	if (!userId || !actor.userId || actor.userId === userId) return null;
	const state = await BlocksBackendService.stateFor(actor, userId);
	return {
		handle: profile.handle.replace(/^@+/, ""),
		name: profile.name,
		blocked: state.blockedByMe,
	};
}
