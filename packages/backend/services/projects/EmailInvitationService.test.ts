import { assert, assertEquals } from "@std/assert";
import type { MailMessage } from "../mail/transport.ts";
import type { InvitationMailRow } from "../mail/invitation-mailer.ts";
import { EmailInvitationService } from "./EmailInvitationService.ts";
import { test } from "@projective/testing";

const ROW: InvitationMailRow = {
	mail_id: "0b8a54c6-7e4f-4a51-9d3a-2c5e1f9b7a10",
	email: "new.person@example.com",
	token: "b".repeat(64),
	project_title: "Brand refresh",
	stage_name: null,
	inviter_name: "Helia Moreno",
	role: "member",
	expires_at: null,
};

function sweep(
	rows: InvitationMailRow[],
	outcome: "sent" | "logged" | "unavailable",
	signing = true,
) {
	const finished: Record<string, unknown>[] = [];
	const claims: unknown[] = [];
	const sent: MailMessage[] = [];
	const lines: string[] = [];
	const run = EmailInvitationService.sendDue(25, {
		appUrl: "https://projective.example",
		linksAvailable: () => Promise.resolve(signing),
		sign: (mailId) => Promise.resolve(signing ? `signed-${mailId}` : null),
		door: (name, args) => {
			if (name === "finish_invitation_mail") finished.push(args);
			if (name === "claim_invitation_mail") claims.push(args);
			return Promise.resolve({ data: name === "claim_invitation_mail" ? rows : null, error: null });
		},
		deliver: (message, _what, devLine) => {
			sent.push(message);
			lines.push(devLine);
			return Promise.resolve(outcome);
		},
	});
	return { run, finished, claims, sent, lines };
}

test("sendDue — each claimed invitation is mailed to its address and finished as sent", async () => {
	const { run, finished, sent } = sweep([ROW], "sent");
	assertEquals((await run).data, { sent: 1, failed: 0 });
	assertEquals(finished, [{ p_mail: ROW.mail_id, p_sent: true }]);
	assertEquals(sent[0].to, ROW.email);
});

test("sendDue — each message carries the stop and wrong-recipient links signed over its row (#753)", async () => {
	const { run, sent } = sweep([ROW], "sent");
	await run;
	const token = encodeURIComponent(`signed-${ROW.mail_id}`);
	assert(sent[0].text.includes(`/mail/stop?token=${token}`));
	assert(sent[0].text.includes(`/mail/wrong-recipient?token=${token}`));
	assertEquals(
		sent[0].headers?.["List-Unsubscribe"],
		`<https://projective.example/api/comms/invite-mail?token=${token}>`,
	);
});

test("sendDue — where no link can be signed, nothing is claimed and nothing is sent (#753)", async () => {
	const { run, claims, sent } = sweep([ROW], "sent", false);
	const result = await run;
	assertEquals(result.ok, false);
	assertEquals(result.status, 503);
	assertEquals(claims.length, 0);
	assertEquals(sent.length, 0);
});

test("sendDue — the development console counts as delivered and shows the link", async () => {
	const { run, lines } = sweep([ROW], "logged");
	await run;
	assert(lines[0].includes(`/invite/${ROW.token}`));
});

test("sendDue — what could not go is finished unsent, to be tried again", async () => {
	const { run, finished } = sweep([ROW], "unavailable");
	assertEquals((await run).data, { sent: 0, failed: 1 });
	assertEquals(finished, [{ p_mail: ROW.mail_id, p_sent: false }]);
});

test("sendDue — nothing claimed, nothing sent", async () => {
	const { run, sent } = sweep([], "sent");
	assertEquals((await run).data, { sent: 0, failed: 0 });
	assertEquals(sent.length, 0);
});

test("resolve — a token of the wrong shape reads invalid before any read", async () => {
	const actor = { userId: "u1", accessToken: "t" } as Parameters<
		typeof EmailInvitationService.resolve
	>[1];
	assertEquals(
		(await EmailInvitationService.resolve("../../etc/passwd", actor)).data?.state,
		"invalid",
	);
	assertEquals(
		(await EmailInvitationService.resolve("A".repeat(64), actor)).data?.state,
		"invalid",
	);
});
