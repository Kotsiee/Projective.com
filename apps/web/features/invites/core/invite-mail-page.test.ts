import { assert, assertEquals } from "@std/assert";
import { INVITE_MAIL_PATHS } from "@server/services/mail/invite-mail-notice.ts";
import {
	type InviteMailPageState,
	inviteMailPageView,
	otherInviteMailHref,
} from "./invite-mail-page.ts";
import { test } from "@projective/testing";

const STATES: InviteMailPageState[] = ["ready", "done", "gone", "invalid"];

test("inviteMailPageView — only a ready page offers a button and the other page", () => {
	for (const action of ["stop", "wrong_recipient"] as const) {
		for (const state of STATES) {
			const view = inviteMailPageView(action, state);
			assert(view.heading.length > 0 && view.title.endsWith("· Projective"), `${action} ${state}`);
			assertEquals(view.button !== null, state === "ready", `${action} ${state} button`);
			assertEquals(view.other !== null, state === "ready", `${action} ${state} other`);
		}
	}
});

test("inviteMailPageView — the report says what it does and that the sender learns nothing about the reader", () => {
	const wrong = inviteMailPageView("wrong_recipient", "ready");
	assert(wrong.body.includes("withdraw the invitation"));
	assert(wrong.body.includes("aren't told anything about you"));
	const stop = inviteMailPageView("stop", "ready");
	assert(stop.body.includes("Nobody is told"));
});

test("otherInviteMailHref — each page links to the other, on the paths the mail's links use", () => {
	assertEquals(otherInviteMailHref("stop", "a.b"), `${INVITE_MAIL_PATHS.wrongRecipient}?token=a.b`);
	assertEquals(
		otherInviteMailHref("wrong_recipient", "a-_.b"),
		`${INVITE_MAIL_PATHS.stop}?token=a-_.b`,
	);
});
