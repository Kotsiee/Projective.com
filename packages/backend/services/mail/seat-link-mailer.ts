import { inviteLinkPath } from "@projective/types/projects";
import type { MailMessage } from "./transport.ts";
import { inviteMailHeaders, type InviteMailLinks, inviteMailWhyLines } from "./invite-mail-notice.ts";

/**
 * seat-link-mailer — the one email a buyer's seat link sends to an address no verified account holds
 * (MK-61's email half, Decision #752), on PROJECTS NO1's pattern and behind the ⚖️ switch every
 * invitation email shares, `project_invite_mail_enabled`.
 *
 * The wording is fixed. The only text a person wrote is the buyer's name, the cohort's name and the
 * listing's title, each through `scheduling.fn_guest_safe_text` in `projects.claim_seat_link_mail`
 * before it reaches here, because this leaves under Projective's name for an inbox that never asked
 * for it. One message per address and cohort in 14 days, never a reminder: it says so, and says
 * ignoring it is safe. A seat link is first come, first served for any signed-in adult, so the mail
 * names no address to sign up with. It ends as every invitation email does (PJ-17, Decision #753):
 * why it came, then the signed Stop these emails and Not meant for you links, with the RFC 8058
 * `List-Unsubscribe` pair in its headers (`invite-mail-notice.ts`).
 */

/** A row of `projects.claim_seat_link_mail`. */
export interface SeatLinkMailRow {
	mail_id: string;
	email: string;
	code: string;
	sponsor_name: string | null;
	cohort_name: string | null;
	listing_title: string | null;
	first_start: string | null;
}

/** The page a seat link opens: `/invite/{code}` on the app's origin. */
export function seatLinkMailLink(appUrl: string, code: string): string {
	return `${appUrl.replace(/\/+$/, "")}${inviteLinkPath(encodeURIComponent(code))}`;
}

/** `Tuesday 9 December 2026, 18:00 UTC`, so the date does not move with the server's zone. */
function startsAt(iso: string): string | null {
	const at = Date.parse(iso);
	if (Number.isNaN(at)) return null;
	// The weekday apart, so no build's ICU puts a comma after it.
	const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(at);
	const day = new Intl.DateTimeFormat("en-GB", {
		day: "numeric",
		month: "long",
		year: "numeric",
		timeZone: "UTC",
	})
		.format(at);
	const time = new Intl.DateTimeFormat("en-GB", {
		hour: "2-digit",
		minute: "2-digit",
		timeZone: "UTC",
	})
		.format(at);
	return `${weekday} ${day}, ${time} UTC`;
}

/** The message a claimed row stands for, ending with the links its row's signed token opens. */
export function seatLinkMessage(
	row: SeatLinkMailRow,
	appUrl: string,
	links: InviteMailLinks,
): MailMessage {
	const sponsor = row.sponsor_name?.trim() || "Someone";
	const what = row.listing_title?.trim() || row.cohort_name?.trim() || "a group session";
	const cohort = row.cohort_name?.trim() && row.cohort_name.trim() !== what
		? ` (${row.cohort_name.trim()})`
		: "";
	const first = row.first_start ? startsAt(row.first_start) : null;

	return {
		to: row.email,
		subject: `${sponsor} shared a seat with you on Projective`,
		text: [
			`${sponsor} booked ${what}${cohort} on Projective and shared one of their seats with you. It's paid for: claiming it costs you nothing.`,
			...(first ? ["", `The first session starts ${first}.`] : []),
			"",
			"Claim your seat:",
			seatLinkMailLink(appUrl, row.code),
			"",
			"Seats on this link go to whoever claims them first, until the first session starts. You'll need to sign in, or make an account, to claim one.",
			"",
			"If you weren't expecting this, you can ignore it. Nothing happens unless you open the link, and this is the only email about this seat.",
			"",
			...inviteMailWhyLines({ inviter: sponsor, what: `a seat on ${what}`, links }),
		].join("\n"),
		headers: inviteMailHeaders(links),
	};
}
