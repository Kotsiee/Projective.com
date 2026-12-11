import type { SupabaseClient } from "supabaseClient";
import {
	type ArchiveBlocker,
	ArchiveBlockerSchema,
	BUSINESS_NOT_ACTIVE_REASON,
	BusinessArchiveBlockerCode,
	TEAM_FULL_REFUSAL,
	TEAM_SEAT_CAP_REASON,
} from "@projective/types/workspace";
import { fail, type FieldErrors, type ServiceResult } from "../ServiceResult.ts";
import { getUserClient } from "../../core/supabase.ts";
import { isPayoutNotReady, payoutNotReadyRefusal } from "../../core/payout-gate.ts";
import { planGateHeaders, planGateRefusal } from "../../core/plan-gate.ts";
import { stepUpRefusalOf } from "../../core/step-up.ts";
import { blockRefusal } from "../../core/block-gate.ts";
import { isTeamPersonaRefused, teamPersonaRefusal } from "../../core/team-persona-gate.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";

/**
 * live-support — the plumbing every live workspace read and write shares: the signed-in guard, the
 * RPC call wrapper, and the ONE mapping from a database refusal onto a {@link ServiceResult}.
 *
 * The workspace tables carry no client write policy; every door is a `SECURITY DEFINER` RPC in the
 * `org` or `finance` schema that resolves the caller from the JWT and re-checks every rule itself
 * (`00001020_functions_org_entities.sql` §6–§17, `00001210_functions_finance_kyc_wallet.sql` §13). So
 * this layer never decides authority — it forwards the caller's session and translates the answer.
 *
 * The refusal convention those functions follow (and {@link refusalFrom} reads):
 * `RAISE … ERRCODE '22023', MESSAGE '<field>: <reason>'` is a field-keyed validation refusal, `42501`
 * is authority, `P0002` is not-found, `23505`/`55000` are conflicts, `23514` is a check constraint.
 * The reader-facing sentence is the part after `<field>: `.
 */

// #region Types

/** An actor that can make a live, RLS-scoped call — narrowed by {@link canReadLive}. */
export type LiveActor = ReadActor & { accessToken: string };

/** The schemas the workspace RPCs live in (`comms` holds the entity-channel doors, Decision #306). */
export type RpcSchema = "org" | "finance" | "security" | "comms";

/** The error shape `@supabase/supabase-js` hands back for a failed PostgREST call. */
export interface DbError {
	code?: string;
	message?: string;
	details?: string | null;
	hint?: string | null;
}

/** An RPC's outcome: its data, or the refusal the caller should return verbatim. */
export type RpcOutcome<T> = { ok: true; data: T } | { ok: false; refusal: ServiceResult<never> };

// #endregion

// #region Sentences

/** The sentence every surface shows when the database cannot be reached. */
export const UNAVAILABLE = "Teams and businesses are unavailable right now. Try again in a moment.";

/** The sentence an anonymous caller gets — every workspace surface is a signed-in surface. */
export const SIGN_IN = "Sign in to manage your teams and businesses.";

/** The refusal for a caller without a session. */
export function signedOut(): ServiceResult<never> {
	return fail(401, { message: SIGN_IN });
}

/** The refusal for a database that answered with something this layer cannot explain. */
export function unavailable(status = 503): ServiceResult<never> {
	return fail(status, { message: UNAVAILABLE });
}

// #endregion

// #region Refusals

/**
 * Message prefixes that name a SUBJECT rather than an input field. A refusal carrying one of these is a
 * sentence about the request as a whole, so it is returned as a message with no field key — keying it
 * to a control that does not exist would leave the form with an error it cannot place.
 */
const SUBJECT_PREFIXES: ReadonlySet<string> = new Set([
	"auth",
	"kind",
	"patch",
	"workspace",
	"member",
	"invitation",
	"invite",
	"request",
	"role",
	"policy",
	"plan",
	"context",
	"wallet",
	"spend",
]);

/** A database field prefix that the SSOT input names differently. */
const FIELD_ALIASES: Readonly<Record<string, string>> = {
	successor: "successorMemberId",
};

/** `first_name` → `firstName`; an already-camel name is unchanged. */
export function camelField(field: string): string {
	const camel = field.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
	return FIELD_ALIASES[camel] ?? camel;
}

/** The reason as a reader sees it: first letter capitalised, one closing full stop. */
export function sentence(reason: string): string {
	const trimmed = reason.replace(/\s+/g, " ").trim();
	if (!trimmed) return trimmed;
	const capital = trimmed[0].toUpperCase() + trimmed.slice(1);
	return /[.!?)]$/.test(capital) ? capital : `${capital}.`;
}

/** Split a `<field>: <reason>` message into its two halves; `null` when it is not in that form. */
export function splitRefusal(message: string): { field: string; reason: string } | null {
	const match = /^([A-Za-z_]+):\s*([\s\S]+)$/.exec(message.trim());
	return match ? { field: match[1], reason: match[2] } : null;
}

/**
 * The business lifecycle's 55000 sub-codes (BB5): `business_not_active` from a spend, hire or billing
 * door, or an archive blocker's code from `org.set_workspace_status`. `null` for any other prefix.
 */
export function lifecycleReason(prefix: string | undefined): string | null {
	if (!prefix) return null;
	if (prefix === BUSINESS_NOT_ACTIVE_REASON) return prefix;
	return BusinessArchiveBlockerCode.safeParse(prefix).success ? prefix : null;
}

/** The archive blockers a refusal's DETAIL carries (`{ blockers: [...] }`), or `[]`. */
export function blockersFromDetail(detail: string | null | undefined): ArchiveBlocker[] {
	if (!detail) return [];
	try {
		const parsed: unknown = JSON.parse(detail);
		const rows = (parsed as { blockers?: unknown })?.blockers;
		if (!Array.isArray(rows)) return [];
		return rows.flatMap((row) => {
			const one = ArchiveBlockerSchema.safeParse(row);
			return one.success ? [one.data] : [];
		});
	} catch {
		return [];
	}
}

/**
 * Map a database refusal onto the result a route returns.
 *
 * The Teams persona gate's `PK403 persona_not_freelancer` → 403 with `details.reason` `persona`
 * (`core/team-persona-gate.ts`) · the earning gate's `PK403 payout_not_ready` → 403 with its fix link
 * (`core/payout-gate.ts`) ·
 * `22023`/`23514`/`22P02` → 422 (field-keyed when the message names a field) · `42501` → 403 (401 when
 * the message is the "sign in" refusal) · `P0002` → 404 · `23505` → 409 (field-keyed) · `55000` → 409
 * (with `details` `{ reason, blockers? }` for a {@link lifecycleReason} sub-code; `blockers` is the
 * archive blockers' codes, comma-joined) ·
 * a plan gate's `PK402 entitlement:` → 402 with `details` `{ reason: "entitlement", entitlement }` (the
 * entitlement key the plan lacks — from `entitlement: <key>: …`, else HINT; `core/plan-gate.ts`).
 * A JWT failure is a 401. Anything else is an error this layer cannot explain to a reader: it is logged
 * in full and answered with a generic 500, never the database's own text.
 */
export function refusalFrom(
	error: DbError | null | undefined,
	label = "workspace",
): ServiceResult<never> {
	const code = error?.code ?? "";
	const message = error?.message ?? "";
	if (code === "PGRST301" || code === "PGRST302" || /\bjwt\b/i.test(message)) {
		return fail(401, { message: "Your session has expired. Sign in again." });
	}
	// An invitation to someone in a block with the inviter (Decision #749): under the handle field.
	const blocked = blockRefusal(error);
	if (blocked) {
		return fail(blocked.status, {
			message: blocked.message,
			errors: { handle: blocked.message },
			details: blocked.details,
		});
	}
	// `security.fn_assert_step_up` (MFA2): an ownership transfer, or a grant that adds a reserved right.
	const stepUp = stepUpRefusalOf(error);
	if (stepUp) return fail(stepUp.status, { message: stepUp.message, details: stepUp.details });
	if (error && isTeamPersonaRefused(error)) {
		const refusal = teamPersonaRefusal(error);
		return fail(refusal.status, { message: refusal.message, details: refusal.details });
	}
	if (error && isPayoutNotReady(error)) {
		const refusal = payoutNotReadyRefusal(error);
		return fail(refusal.status, { message: refusal.message, details: refusal.details });
	}
	const parts = splitRefusal(message);
	const reason = sentence(parts?.reason ?? message);
	const field = parts && !SUBJECT_PREFIXES.has(parts.field) ? camelField(parts.field) : null;
	const keyed = (status: number): ServiceResult<never> => {
		const errors: FieldErrors | undefined = field ? { [field]: reason } : undefined;
		return fail(status, { message: reason, errors });
	};
	switch (code) {
		case "22023":
		case "23514":
			return keyed(422);
		case "22P02":
			return fail(422, { message: "One of those references isn't valid." });
		case "42501":
			if (parts?.field === "auth" && /sign in/i.test(parts.reason)) return signedOut();
			return fail(403, { message: reason || "You can't do that here." });
		case "P0002":
		case "PB404":
			if (parts && /^not found$/i.test(parts.reason.trim())) {
				return fail(404, { message: `That ${parts.field} doesn't exist.` });
			}
			return fail(404, { message: reason || "That no longer exists." });
		case "23505":
			return keyed(409);
		case "55000":
		case "PC409": {
			const lifecycle = code === "55000" ? lifecycleReason(parts?.field) : null;
			if (lifecycle) {
				// Details are scalars: every blocker's code, comma-joined, in the database's order.
				const blockers = blockersFromDetail(error?.details).map((b) => b.code).join(",");
				return fail(409, {
					message: reason,
					details: blockers ? { reason: lifecycle, blockers } : { reason: lifecycle },
				});
			}
			return fail(409, { message: reason });
		}
		case "PK402": {
			const refusal = planGateRefusal(error ?? {});
			return fail(refusal.status, { message: refusal.message, details: refusal.details });
		}
		default:
			console.error(`[workspace:${label}]`, code, message, error?.details ?? "");
			return fail(500, { message: "That couldn't be completed. Try again in a moment." });
	}
}

/**
 * The invitee's answer (`org.respond_to_workspace_invitation`) mapped with its one door-specific code:
 * on this door a `55000 plan:` refusal can only be `org.fn_assert_seat` (a business's manager cap is a
 * `PK402` plan gate, and creating is not this door), so it becomes a 409 with `details.reason`
 * `seat_cap` and the sentence the invitation strip shows. Everything else is {@link refusalFrom}'s.
 */
export function inviteAnswerRefusal(error: DbError | null | undefined): ServiceResult<never> {
	if (error?.code === "55000" && splitRefusal(error.message ?? "")?.field === "plan") {
		return fail(409, {
			message: TEAM_FULL_REFUSAL,
			details: { reason: TEAM_SEAT_CAP_REASON },
		});
	}
	return refusalFrom(error, "respond_to_workspace_invitation");
}

// #endregion

// #region Calls

/**
 * The caller's user-scoped client. Every workspace call runs AS the caller, never as the service role.
 * A development build's plan-gates override rides along as a header (`core/plan-gate.ts`).
 */
export function clientFor(actor: LiveActor): SupabaseClient {
	return getUserClient(actor.accessToken, planGateHeaders(actor.planGatesOverride));
}

/**
 * Call one RPC as the caller and hand back its data or its mapped refusal.
 *
 * Throws only when the transport itself fails (the fat service turns that into a 503); a raised
 * refusal is data, not an exception. `refuse` replaces {@link refusalFrom} for a door that names one
 * of its refusals more precisely ({@link inviteAnswerRefusal}).
 */
export async function callRpc<T>(
	actor: LiveActor,
	schema: RpcSchema,
	name: string,
	args: Record<string, unknown> = {},
	refuse: (error: DbError) => ServiceResult<never> = (error) => refusalFrom(error, name),
): Promise<RpcOutcome<T>> {
	const { data, error } = await clientFor(actor).schema(schema).rpc(name, args);
	if (error) return { ok: false, refusal: refuse(error) };
	return { ok: true, data: data as T };
}

/** Whether an actor can make a live call — re-exported so callers need one import. */
export function isLive(actor: ReadActor): actor is LiveActor {
	return canReadLive(actor);
}

// #endregion

// #region Identifiers

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a value is a canonical uuid — every row the workspace RPCs take is addressed by one. */
export function isUuid(value: string | null | undefined): value is string {
	return typeof value === "string" && UUID_RE.test(value.trim());
}

/**
 * The refusal for a malformed id, BEFORE it reaches Postgres (where it would surface as a bare
 * `22P02`). Field-keyed so the form can point at the control that carried it.
 */
export function badId(field: string, noun: string): ServiceResult<never> {
	const message = `That ${noun} doesn't exist.`;
	return fail(404, { message, errors: { [field]: message } });
}

// #endregion
