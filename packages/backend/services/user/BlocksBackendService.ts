import {
	BlockAnswerSchema,
	type BlockedPerson,
	BlockedPersonRowSchema,
	type BlockRequest,
	type BlockState,
	PersonBlockRowSchema,
	UnblockAnswerSchema,
} from "@projective/types/org";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { getUserClient, isAuthBackendLive } from "../../core/supabase.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import { mediaUrl, parseMediaRef } from "../files/public-media.ts";
import { personAvatarUrl } from "../media/sign-in-picture-href.ts";

/**
 * BlocksBackendService — blocking between two people (Decision #749, PJ-78), under the caller's own
 * session. The rules live in the definers `org.block_person`, `org.unblock_person` and
 * `org.list_blocked_people` (00001043); this service resolves a handle to its person, calls them and
 * shapes their answers. Live only: with no database there is nobody to block, so a write answers 503
 * and the list is empty.
 */

// #region Messages
const SIGN_IN = "Sign in to block someone.";
const EXPIRED = "Your session has expired. Please sign in again.";
const OFFLINE = "Blocking isn't available in this environment.";
const UNAVAILABLE = "That didn't go through. Try again in a moment.";
const NOBODY = "No one on Projective has that handle.";
// #endregion

type LiveActor = ReadActor & { accessToken: string };

interface Person {
	userId: string;
	name: string;
}

/** The person a handle names, as the caller may see them; `null` for nobody. THROWS on a failed read. */
async function personOf(actor: LiveActor, handle: string): Promise<Person | null> {
	const { data, error } = await getUserClient(actor.accessToken).schema("org").from("users_public")
		.select("user_id, username, first_name, last_name").eq("username", handle).maybeSingle();
	if (error) throw new Error(`org.users_public read failed: ${error.message}`);
	const row = data as
		| { user_id: string; username: string; first_name: string | null; last_name: string | null }
		| null;
	if (!row) return null;
	const name = [row.first_name, row.last_name].filter(Boolean).join(" ").trim() || row.username;
	return { userId: row.user_id, name };
}

/** The guard every door shares: a live, signed-in caller. */
function gate(actor: ReadActor): ServiceResult<never> | null {
	if (!actor.userId) return fail(401, { message: SIGN_IN });
	if (!isAuthBackendLive()) return fail(503, { message: OFFLINE });
	if (!canReadLive(actor)) return fail(401, { message: EXPIRED });
	return null;
}

export class BlocksBackendService {
	/**
	 * Block the person at `input.handle` as the caller. Idempotent: blocking someone already blocked
	 * answers the block that stands. Their person grants and follows between the two go, both ways;
	 * nobody is told.
	 */
	static async block(
		actor: ReadActor,
		input: BlockRequest,
	): Promise<ServiceResult<{ blocked: true; userId: string; name: string; blockedAt: string }>> {
		const refused = gate(actor);
		if (refused) return refused;
		const live = actor as LiveActor;
		try {
			const person = await personOf(live, input.handle);
			if (!person) return fail(404, { message: NOBODY });
			if (person.userId === actor.userId) {
				return fail(422, { message: "You can't block yourself." });
			}
			const { data, error } = await getUserClient(live.accessToken).schema("org")
				.rpc("block_person", { p_user: person.userId });
			if (error) {
				if (error.code === "22023") return fail(422, { message: "You can't block yourself." });
				if (error.code === "P0002") return fail(404, { message: NOBODY });
				if (error.code === "42501") return fail(401, { message: EXPIRED });
				return fail(503, { message: UNAVAILABLE });
			}
			const answer = BlockAnswerSchema.safeParse(data);
			if (!answer.success) return fail(502, { message: UNAVAILABLE });
			return ok(
				{
					blocked: true as const,
					userId: person.userId,
					name: person.name,
					blockedAt: answer.data.blockedAt,
				},
				{ message: `You blocked ${person.name}.` },
			);
		} catch {
			return fail(503, { message: UNAVAILABLE });
		}
	}

	/** Lift the caller's own block on the person at `input.handle`. Idempotent. */
	static async unblock(
		actor: ReadActor,
		input: BlockRequest,
	): Promise<ServiceResult<{ blocked: false; userId: string; name: string }>> {
		const refused = gate(actor);
		if (refused) return refused;
		const live = actor as LiveActor;
		try {
			const person = await personOf(live, input.handle);
			if (!person) return fail(404, { message: NOBODY });
			const { data, error } = await getUserClient(live.accessToken).schema("org")
				.rpc("unblock_person", { p_user: person.userId });
			if (error) {
				if (error.code === "22023") return fail(422, { message: "You can't block yourself." });
				if (error.code === "42501") return fail(401, { message: EXPIRED });
				return fail(503, { message: UNAVAILABLE });
			}
			if (!UnblockAnswerSchema.safeParse(data).success) return fail(502, { message: UNAVAILABLE });
			return ok(
				{ blocked: false as const, userId: person.userId, name: person.name },
				{ message: `You unblocked ${person.name}.` },
			);
		} catch {
			return fail(503, { message: UNAVAILABLE });
		}
	}

	/** The people the caller has blocked, newest first: Settings → Privacy's Blocked people list. */
	static async list(actor: ReadActor): Promise<ServiceResult<{ people: BlockedPerson[] }>> {
		if (!actor.userId) return fail(401, { message: "Sign in to see who you've blocked." });
		if (!isAuthBackendLive()) return ok({ people: [] });
		if (!canReadLive(actor)) return fail(401, { message: EXPIRED });
		try {
			const { data, error } = await getUserClient(actor.accessToken).schema("org")
				.rpc("list_blocked_people");
			if (error) return fail(503, { message: "Your blocked people couldn't be loaded." });
			const rows = BlockedPersonRowSchema.array().safeParse(data ?? []);
			if (!rows.success) return fail(502, { message: "Your blocked people couldn't be loaded." });
			return ok({
				people: rows.data.map((row) => ({
					userId: row.userId,
					handle: row.handle,
					name: row.name,
					avatar: personAvatarUrl({
						uploaded: mediaUrl(parseMediaRef(row.avatar), "sm"),
						oauth: row.oauthAvatar,
					}),
					blockedAt: row.blockedAt,
				})),
			});
		} catch {
			return fail(503, { message: "Your blocked people couldn't be loaded." });
		}
	}

	/**
	 * Whether the caller has blocked `userId`, for a control that offers Block or Unblock. Reads only the
	 * caller's own rows ("People read the blocks they made"), so a block the other person holds is never
	 * revealed. `false` for a guest, offline, or on a failed read: the control then offers Block, and a
	 * press answers the truth.
	 */
	static async stateFor(actor: ReadActor, userId: string | null | undefined): Promise<BlockState> {
		if (!userId || !actor.userId || userId === actor.userId) return { blockedByMe: false };
		if (!isAuthBackendLive() || !canReadLive(actor)) return { blockedByMe: false };
		try {
			const { data, error } = await getUserClient(actor.accessToken).schema("org").from(
				"person_blocks",
			)
				.select("id, blocker_user_id, blocked_user_id, created_at, lifted_at")
				.eq("blocker_user_id", actor.userId).eq("blocked_user_id", userId).is("lifted_at", null)
				.maybeSingle();
			if (error || !data) return { blockedByMe: false };
			return { blockedByMe: PersonBlockRowSchema.safeParse(data).success };
		} catch {
			return { blockedByMe: false };
		}
	}
}
