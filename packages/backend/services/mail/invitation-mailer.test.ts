import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { invitationLink, type InvitationMailRow, invitationMessage } from "./invitation-mailer.ts";
import { inviteMailLinks } from "./invite-mail-notice.ts";
import { test } from "@projective/testing";

const ROW: InvitationMailRow = {
	mail_id: "m1",
	email: "new.person@example.com",
	token: "a".repeat(64),
	project_title: "Brand refresh",
	stage_name: "Discovery",
	inviter_name: "Helia Moreno",
	role: "freelancer",
	expires_at: "2026-12-09T10:00:00Z",
};

const LINKS = inviteMailLinks("https://projective.example", "p4yl0ad.s1gn");

test("invitationLink — the invitation's own /invite/<token> on the app's origin", () => {
	assertEquals(
		invitationLink("https://projective.example/", ROW.token),
		`https://projective.example/invite/${ROW.token}`,
	);
});

test("invitationMessage — names the inviter, the stage and the project, and carries the link", () => {
	const message = invitationMessage(ROW, "https://projective.example", LINKS);
	assertEquals(message.to, ROW.email);
	assertEquals(message.subject, "Helia Moreno invited you to Discovery on Projective");
	assertStringIncludes(message.text, "Brand refresh · Discovery");
	assertStringIncludes(message.text, "as a freelancer");
	assertStringIncludes(message.text, `https://projective.example/invite/${ROW.token}`);
	assertStringIncludes(message.text, "9 December 2026");
});

test("invitationMessage — says which address opens it, and that ignoring it is safe", () => {
	const { text } = invitationMessage(ROW, "https://projective.example", LINKS);
	assertStringIncludes(text, `sign up with ${ROW.email}`);
	assertStringIncludes(text, "you can ignore it");
	assert(!/remind/i.test(text), "one transactional mail: it promises no reminder");
});

test("invitationMessage — a whole-project invitation with no inviter name still reads", () => {
	const { subject, text } = invitationMessage(
		{ ...ROW, stage_name: null, inviter_name: null, role: "admin", expires_at: null },
		"https://projective.example",
		LINKS,
	);
	assertEquals(subject, "Someone invited you to Brand refresh on Projective");
	assertStringIncludes(text, "as an admin");
	assert(!text.includes("expires"), "no expiry, no expiry line");
});

test("invitationMessage — says why it came, that no account was made, and how to stop it (#753)", () => {
	const { text, headers } = invitationMessage(ROW, "https://projective.example", LINKS);
	assertStringIncludes(text, "Why you're getting this");
	assertStringIncludes(
		text,
		"Helia Moreno entered this address on Projective to invite you to Brand refresh · Discovery.",
	);
	assertStringIncludes(text, "Projective has not made an account for you");
	assertStringIncludes(text, `Stop them for this address:\n${LINKS.stop}`);
	assertStringIncludes(text, "Not meant for you?");
	assertStringIncludes(text, "let Helia Moreno know it reached the wrong person");
	assertStringIncludes(text, LINKS.wrongRecipient);
	assertEquals(headers?.["List-Unsubscribe"], `<${LINKS.oneClick}>`);
	assertEquals(headers?.["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
});
