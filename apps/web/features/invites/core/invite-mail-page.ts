import type { InviteMailAction } from "@server/services/mail/invite-mail-notice.ts";

/**
 * invite-mail-page — what `/mail/stop` and `/mail/wrong-recipient` say (PJ-17, Decision #753), as
 * data, so the island only lays it out and a test can read every state. The pages sit behind the two
 * links every invitation email carries; whoever opens one may never have heard of Projective, so each
 * state says one thing and sells nothing.
 *
 * Nothing here names the address or the project: the page cannot know them until a press, and the
 * press's answer is worded by `InviteMailLinkService` (`INVITE_MAIL_COPY`).
 */

/** Where a page is: before the press, after it, or on a link that cannot be pressed. */
export type InviteMailPageState = "ready" | "done" | "invalid" | "gone";

/** What the handler hands the page. */
export interface InviteMailPageData {
	action: InviteMailAction;
	state: InviteMailPageState;
	/** The other link's page, for the same token: offered under the button. `null` once pressed. */
	otherHref: string | null;
	/** The press's answer, worded by the service. */
	notice?: string | null;
	/** Why a press did not land (a 503); the button stays. */
	refusal?: string | null;
}

/** The words one state of one page shows. */
export interface InviteMailPageView {
	/** The browser tab's title. */
	title: string;
	heading: string;
	/** What pressing does, or what has happened. */
	body: string;
	/** The one button, while there is something to press. */
	button: string | null;
	/** The way to the other page, while there is something to press. */
	other: string | null;
}

const READY: Record<InviteMailAction, Omit<InviteMailPageView, "title">> = {
	stop: {
		heading: "Stop invitation emails",
		body:
			"Projective will stop sending invitation emails to the address this link was sent to. Nobody is told, and an invitation you already have still opens if you want it.",
		button: "Stop these emails",
		other: "This email wasn't meant for me",
	},
	wrong_recipient: {
		heading: "Not meant for you?",
		body:
			"Tell us, and we'll withdraw the invitation, stop invitation emails to this address and let whoever sent it know it reached the wrong person. They aren't told anything about you.",
		button: "It wasn't meant for me",
		other: "Only stop the emails",
	},
};

const TITLE: Record<InviteMailAction, string> = {
	stop: "Stop invitation emails · Projective",
	wrong_recipient: "Not meant for you · Projective",
};

/** The words for one page in one state. */
export function inviteMailPageView(
	action: InviteMailAction,
	state: InviteMailPageState,
): InviteMailPageView {
	const title = TITLE[action];
	switch (state) {
		case "ready":
			return { title, ...READY[action] };
		case "done":
			return {
				title,
				heading: action === "stop" ? "Invitation emails stopped" : "Thanks for telling us",
				body: "",
				button: null,
				other: null,
			};
		case "gone":
			return { title, heading: "This link no longer works", body: "", button: null, other: null };
		case "invalid":
			return { title, heading: "This link isn't valid", body: "", button: null, other: null };
	}
}

/** The other page's address for the same token. */
export function otherInviteMailHref(action: InviteMailAction, token: string): string {
	const path = action === "stop" ? "/mail/wrong-recipient" : "/mail/stop";
	return `${path}?${new URLSearchParams({ token })}`;
}
