import { BLOCK_REFUSAL_CODE, type BlockRefusalKind } from "@projective/types/org";

/**
 * block-gate — the one reading of a block refusal (Decision #749, PJ-78). Every door a block guards
 * raises SQLSTATE `PB403` through `org.fn_refuse_if_blocked`: its message is already the sentence to
 * show (the blocker named and told how to undo it, or the neutral sentence the other side reads), and
 * its HINT says which. A service turns that into a 403 carrying `details.refusal`, so a surface can offer
 * Unblock to the person who blocked and nothing to the other.
 */

/** A database error as supabase-js reports it. */
export interface BlockDbError {
	code?: string;
	message?: string;
	hint?: string | null;
}

/** A block refusal, ready for a `ServiceResult` failure. */
export interface BlockRefusal {
	status: 403;
	message: string;
	details: { refusal: BlockRefusalKind };
}

/** Whether a database error is a block refusal. */
export function isBlockRefusal(error: BlockDbError | null | undefined): boolean {
	return error?.code === BLOCK_REFUSAL_CODE;
}

/** The refusal a `PB403` means, or `null` for any other error. */
export function blockRefusal(error: BlockDbError | null | undefined): BlockRefusal | null {
	if (!error || error.code !== BLOCK_REFUSAL_CODE) return null;
	const refusal: BlockRefusalKind = error.hint === "blocked_by_you"
		? "blocked_by_you"
		: "unavailable";
	const message = (error.message ?? "").trim() || "You can't do that with this person.";
	return { status: 403, message, details: { refusal } };
}
