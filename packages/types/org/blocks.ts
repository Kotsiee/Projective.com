import { z } from "zod";

/**
 * org.person_blocks — blocking between two people (Decision #749, PJ-78): the Zod SSOT for the table,
 * the three doors (`org.block_person`, `org.unblock_person`, `org.list_blocked_people`) and the one
 * refusal every guarded door raises. Backs `documentation/database/org/*`.
 *
 * A block works both ways whoever made it. While it stands neither person can open or write in a
 * one-to-one conversation with the other, share a file with the other by name, invite the other to a
 * project, team or business, apply to the other's project, ask the other for a quote, or follow the
 * other. Shared projects, their rooms, escrow, disputes and reviews carry on, and so do the team or
 * business channels and groups both are already in. A block is never a verdict: nothing reads it into
 * Standing or a ranking. The person who blocked is told so where a refusal lands; the other reads a
 * neutral sentence and is never told.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = z.string().regex(UUID_RE, "Expected a UUID.");
const timestamp = z.string();

// #region The table
/** One row of `org.person_blocks`, as the blocker reads it ("People read the blocks they made"). */
export const PersonBlockRowSchema = z.object({
	id: uuid,
	blocker_user_id: uuid,
	blocked_user_id: uuid,
	created_at: timestamp,
	/**
	 * When the blocker unblocked; `null` while the block stands. A row is never deleted while both
	 * accounts stand.
	 */
	lifted_at: timestamp.nullable(),
});
export type PersonBlockRow = z.infer<typeof PersonBlockRowSchema>;
// #endregion

// #region The doors
/** What `org.block_person` answers. A second press answers the block that stands, revoking nothing. */
export const BlockAnswerSchema = z.object({
	blocked: z.literal(true),
	userId: uuid,
	blockedAt: timestamp,
	/** Person file grants between the two, revoked both ways by this block. */
	revokedGrants: z.number().int().nonnegative(),
	/** Follows between the two, removed both ways by this block. */
	removedFollows: z.number().int().nonnegative(),
});
export type BlockAnswer = z.infer<typeof BlockAnswerSchema>;

/** What `org.unblock_person` answers. It lifts the caller's own block only. */
export const UnblockAnswerSchema = z.object({
	blocked: z.literal(false),
	userId: uuid,
});
export type UnblockAnswer = z.infer<typeof UnblockAnswerSchema>;

/** One row of `org.list_blocked_people`: a person the caller blocked, newest first. */
export const BlockedPersonRowSchema = z.object({
	userId: uuid,
	handle: z.string(),
	name: z.string(),
	/** `files.fn_public_media_ref` of the person's avatar, or `null`. */
	avatar: z.unknown().nullable(),
	/** The sign-in provider's picture, or `null`. */
	oauthAvatar: z.string().nullable(),
	blockedAt: timestamp,
});
export type BlockedPersonRow = z.infer<typeof BlockedPersonRowSchema>;

/** A blocked person as Settings → Privacy lists them: the avatar resolved to a URL. */
export interface BlockedPerson {
	userId: string;
	handle: string;
	name: string;
	/** The `sm` avatar URL, else the sign-in picture, else `null` for the default picture. */
	avatar: string | null;
	blockedAt: string;
}

/** `POST` / `DELETE /api/user/blocks`: the person, by their handle (with or without its `@`). */
export const BlockRequestSchema = z.object({
	handle: z.string().trim().min(1, "Choose someone to block.").max(64)
		.transform((h) => h.replace(/^@+/, "").toLowerCase()),
}).strict();
export type BlockRequest = z.infer<typeof BlockRequestSchema>;

/** What the viewer's relation to a person is, for a control that offers Block or Unblock. */
export interface BlockState {
	/** Whether the viewer has blocked this person (a block the other holds is never revealed). */
	blockedByMe: boolean;
}
// #endregion

// #region The refusal
/** The SQLSTATE every door guarded by a block raises (`org.fn_refuse_if_blocked`). */
export const BLOCK_REFUSAL_CODE = "PB403";

/**
 * Who a block refusal is said to: `blocked_by_you` names the person the caller blocked and how to undo
 * it; `unavailable` is the neutral sentence the other side reads, which never says "block".
 */
export const BlockRefusalKind = z.enum(["blocked_by_you", "unavailable"]);
export type BlockRefusalKind = z.infer<typeof BlockRefusalKind>;

/** The actions a block refuses (`org.fn_refuse_if_blocked`'s `p_action`). */
export const BLOCKED_ACTIONS = ["message", "share", "invite", "apply", "quote", "follow"] as const;
export type BlockedAction = (typeof BLOCKED_ACTIONS)[number];

/** The neutral sentence for each action — the SQL's own words, pinned by blocks.contract.test.ts. */
export const NEUTRAL_BLOCK_REFUSAL: Readonly<Record<BlockedAction, string>> = Object.freeze({
	message: "You can't message this person.",
	share: "You can't share this file with this person.",
	invite: "You can't invite this person.",
	apply: "You can't apply to this project.",
	quote: "You can't ask this person for a quote.",
	follow: "You can't follow this person.",
});
// #endregion
