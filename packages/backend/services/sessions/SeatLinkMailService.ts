import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { serverEnv } from "../../core/env.ts";
import { getServiceClient, isMocksForced } from "../../core/supabase.ts";
import {
	seatLinkMailLink,
	type SeatLinkMailRow,
	seatLinkMessage,
} from "../mail/seat-link-mailer.ts";
import {
	inviteMailLinks,
	inviteMailLinksAvailable,
	signInviteMailToken,
} from "../mail/invite-mail-notice.ts";
import { deliverMail, inviteTransport } from "../mail/transport.ts";

/**
 * SeatLinkMailService — the sender of seat links a buyer emailed (MK-61's email half, Decision #752),
 * on PROJECTS NO1's pattern ({@link ../projects/EmailInvitationService.ts}).
 *
 * The buyer's door (`projects.mail_cohort_seat_link`, through `SessionBackendService.mailSeatLink`)
 * only queues a mail; this sends what is queued, as the service role, from the
 * `projects-invitation-mail` job (`POST /api/projects/cron/invitation-mail`). Nothing goes while the ⚖️
 * switch every invitation email shares, `project_invite_mail_enabled`, is off: the claim answers
 * nothing, and what waits stays queued.
 *
 * Every mail carries the two links the owner's ruling requires of invitation email (PJ-17, Decision
 * #753), signed for its own queue row (`signInviteMailToken("seat_share", …)`). With no key to sign
 * them the run claims nothing and answers 503, and a row whose token cannot be signed is finished
 * unsent, never mailed bare. A pressed link reaches `projects.act_on_seat_link_mail` through
 * `InviteMailLinkService`.
 */

/** A door call, as supabase-js answers it. Tests pass their own, so nothing here needs a database. */
type Door = (
	name: string,
	args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

/** The sender's surroundings, injectable for tests. */
export interface SeatLinkMailDeps {
	door: Door;
	deliver: typeof deliverMail;
	appUrl: string;
	/** Whether the links can be signed here at all: asked before anything is claimed. */
	linksAvailable: () => Promise<boolean>;
	/** The signed token for one queue row's links, or null. */
	sign: (mailId: string) => Promise<string | null>;
}

const serviceDoor: Door = (name, args) => {
	try {
		return getServiceClient().schema("projects").rpc(name, args);
	} catch (error) {
		if (!isMocksForced(error)) throw error;
		return Promise.resolve({ data: null, error: { message: error.message } });
	}
};

export class SeatLinkMailService {
	/**
	 * Send what is waiting, up to `limit`. Never throws: a link the buyer sent stands whether or not its
	 * email has gone yet, so what could not go is left to the next run and stops after its fifth refusal
	 * (`projects.finish_seat_link_mail`).
	 */
	static async sendDue(
		limit = 25,
		deps: SeatLinkMailDeps = {
			door: serviceDoor,
			// Mail to someone with no account leaves from the invites sender, as NO1's does (#571).
			deliver: (message, what, devLine) =>
				deliverMail(message, what, devLine, { transport: inviteTransport() }),
			appUrl: serverEnv().appUrl,
			linksAvailable: () => inviteMailLinksAvailable(),
			sign: (mailId) => signInviteMailToken("seat_share", mailId),
		},
	): Promise<ServiceResult<{ sent: number; failed: number }>> {
		if (!(await deps.linksAvailable())) {
			console.error(
				"[seat-links:send] no link can be signed (COMMS_DISPATCH_SECRET); nothing was claimed.",
			);
			return fail(503, { message: "Seat-link mail cannot carry its links here." });
		}
		const { data, error } = await deps.door("claim_seat_link_mail", { p_limit: limit });
		if (error) {
			console.error("[seat-links:send]", error.message);
			return fail(503, { message: "Seat-link mail could not be claimed." });
		}
		let sent = 0;
		let failed = 0;
		for (const row of (data ?? []) as SeatLinkMailRow[]) {
			const token = await deps.sign(row.mail_id);
			if (!token) {
				// Only a malformed row id gets here once signing is available: never send a mail bare.
				await deps.door("finish_seat_link_mail", { p_mail: row.mail_id, p_sent: false });
				failed++;
				continue;
			}
			const message = seatLinkMessage(row, deps.appUrl, inviteMailLinks(deps.appUrl, token));
			const outcome = await deps.deliver(
				message,
				"seat link email",
				`[dev mail] ${message.subject} to ${row.email} -> ${
					seatLinkMailLink(deps.appUrl, row.code)
				}`,
			);
			const delivered = outcome !== "unavailable";
			const finished = await deps.door("finish_seat_link_mail", {
				p_mail: row.mail_id,
				p_sent: delivered,
			});
			if (finished.error) console.error("[seat-links:send]", finished.error.message);
			if (delivered) sent++;
			else failed++;
		}
		return ok({ sent, failed });
	}
}
