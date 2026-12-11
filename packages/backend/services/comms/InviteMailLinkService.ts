import type { SupabaseClient } from "supabaseClient";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { getServiceClient, mocksForcedResult } from "../../core/supabase.ts";
import {
	type InviteMailAction,
	type InviteMailKind,
	verifyInviteMailToken,
} from "../mail/invite-mail-notice.ts";

/**
 * InviteMailLinkService — the two links every INVITATION EMAIL carries (PJ-17, Decision #753), pressed
 * by whoever reads the inbox, signed out: **stop** these emails, or report that the mail reached the
 * **wrong recipient**. Behind `/mail/stop`, `/mail/wrong-recipient` and the RFC 8058 one-click URL
 * `/api/comms/invite-mail`.
 *
 * The signed token (`mail/invite-mail-notice.ts`) names one queue row and its kind, never an address.
 * A token this server did not sign is refused 404 before any database read, so a guessed or altered
 * link learns nothing, not even whether a mail exists. A signed one is handed to its kind's
 * service-role door, which resolves the row to its address and acts idempotently:
 * `comms.invite_mail_opt_outs` takes the address (by hash), and a report also withdraws the invitation
 * and tells whoever sent it.
 *
 * **Each kind of invitation mail** has its door in {@link INVITE_MAIL_DOORS}: a project or stage
 * invitation's (`projects.act_on_invitation_mail`) and a buyer's seat link's
 * (`projects.act_on_seat_link_mail`, MK-61, Decision #752), each
 * `(p_mail uuid, p_action text) → 'done' | 'taken' | 'gone'`, granted to `service_role` alone.
 */

// #region Doors
/** What a door answers: acted (or already had), the invitation was since taken, or no such sent mail. */
export type InviteMailDoorAnswer = "done" | "taken" | "gone";

/** One kind's service-role door. */
export interface InviteMailDoor {
	schema: string;
	fn: string;
}

/** Each kind's door. A kind with no door yet reads as an invalid link. */
export const INVITE_MAIL_DOORS: Readonly<Partial<Record<InviteMailKind, InviteMailDoor>>> = {
	project_invitation: { schema: "projects", fn: "act_on_invitation_mail" },
	seat_share: { schema: "projects", fn: "act_on_seat_link_mail" },
};

const ANSWERS: ReadonlySet<string> = new Set<InviteMailDoorAnswer>(["done", "taken", "gone"]);

/** The database half, behind a seam for tests. */
export type InviteMailDoorCall = (
	door: InviteMailDoor,
	mailId: string,
	action: InviteMailAction,
) => Promise<InviteMailDoorAnswer>;

const callLive: InviteMailDoorCall = async (door, mailId, action) => {
	const db = getServiceClient().schema(door.schema) as unknown as SupabaseClient;
	const { data, error } = await db.rpc(door.fn, { p_mail: mailId, p_action: action });
	if (error) throw new Error(`${door.schema}.${door.fn} failed (${error.code ?? "no code"})`);
	if (typeof data !== "string" || !ANSWERS.has(data)) {
		throw new Error(`${door.schema}.${door.fn} answered an unknown outcome`);
	}
	return data as InviteMailDoorAnswer;
};
// #endregion

// #region Wording
/** Every sentence the pages and the one-click answer can say. One place, so they agree. */
export const INVITE_MAIL_COPY = {
	invalid: "This link isn't valid. Use the link in the email exactly as it arrived.",
	gone:
		"This link no longer does anything. If invitation emails still reach you, use the link in the newest one.",
	unavailable: "That couldn't be done just now. Try again in a moment.",
	stopped:
		"Projective won't send invitation emails to this address again. Any invitation you already have still opens if you want it.",
	reported:
		"The invitation is withdrawn, Projective won't send invitation emails to this address again, and whoever sent it has been told it reached the wrong person.",
	reportedTaken:
		"This invitation has already been accepted by the account that holds this address, so there is nothing to withdraw. Projective doesn't send invitation emails to an address an account holds.",
} as const;
// #endregion

// #region Service
/** What a pressed link reports back. */
export interface InviteMailLinkOutcome {
	answer: InviteMailDoorAnswer;
}

export interface InviteMailLinkDeps {
	verify: typeof verifyInviteMailToken;
	call: InviteMailDoorCall;
}

const liveDeps = (): InviteMailLinkDeps => ({ verify: verifyInviteMailToken, call: callLive });

export class InviteMailLinkService {
	/**
	 * Whether a link is one this server signed, for a kind that has a door: what a page's GET asks
	 * before offering its button. Reads nothing from the database and says nothing about the mail.
	 */
	static async check(
		token: string | null,
		deps: Partial<InviteMailLinkDeps> = {},
	): Promise<ServiceResult<{ kind: InviteMailKind }>> {
		const d = { ...liveDeps(), ...deps };
		const named = await d.verify(token);
		if (!named || !INVITE_MAIL_DOORS[named.kind]) {
			return fail(404, { message: INVITE_MAIL_COPY.invalid });
		}
		return ok({ kind: named.kind });
	}

	/**
	 * Spend a link: `stop` or `wrong_recipient`. 404 for anything this server did not sign; otherwise
	 * the door's answer, worded. A second press answers the same and changes nothing.
	 */
	static async act(
		token: string | null,
		action: InviteMailAction,
		deps: Partial<InviteMailLinkDeps> = {},
	): Promise<ServiceResult<InviteMailLinkOutcome>> {
		const d = { ...liveDeps(), ...deps };
		const named = await d.verify(token);
		const door = named ? INVITE_MAIL_DOORS[named.kind] : undefined;
		if (!named || !door) return fail(404, { message: INVITE_MAIL_COPY.invalid });
		try {
			const answer = await d.call(door, named.mailId, action);
			if (answer === "gone") return fail(410, { message: INVITE_MAIL_COPY.gone });
			const message = action === "stop"
				? INVITE_MAIL_COPY.stopped
				: answer === "taken"
				? INVITE_MAIL_COPY.reportedTaken
				: INVITE_MAIL_COPY.reported;
			return ok({ answer }, { message });
		} catch (error) {
			const forced = mocksForcedResult(error);
			if (forced) return forced;
			console.error("[comms:invite-mail]", error instanceof Error ? error.message : error);
			return fail(503, { message: INVITE_MAIL_COPY.unavailable });
		}
	}
}
// #endregion
