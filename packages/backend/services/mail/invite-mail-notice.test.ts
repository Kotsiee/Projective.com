import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { InviteMailKind, InviteMailOptOutReason } from "@projective/types/comms";
import {
	INVITE_MAIL_KINDS,
	inviteMailHeaders,
	inviteMailLinks,
	inviteMailLinksAvailable,
	inviteMailWhyLines,
	signInviteMailToken,
	verifyInviteMailToken,
} from "./invite-mail-notice.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

const SECRET = "s".repeat(40);
const OTHER = "o".repeat(40);
const MAIL = "0b8a54c6-7e4f-4a51-9d3a-2c5e1f9b7a10";

test("signInviteMailToken — round-trips the kind and the queue row, and names no address", async () => {
	const token = await signInviteMailToken("project_invitation", MAIL, SECRET);
	assert(token);
	assert(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token), "URL-safe, one dot");
	assertEquals(await verifyInviteMailToken(token, SECRET), {
		kind: "project_invitation",
		mailId: MAIL,
	});

	const seat = await signInviteMailToken("seat_share", MAIL, SECRET);
	assertNotEquals(seat, token);
	assertEquals((await verifyInviteMailToken(seat, SECRET))?.kind, "seat_share");
});

test("verifyInviteMailToken — refuses another key, a changed byte, a swapped kind and junk", async () => {
	const token = (await signInviteMailToken("project_invitation", MAIL, SECRET))!;
	assertEquals(await verifyInviteMailToken(token, OTHER), null);

	const [payload, sig] = token.split(".");
	const flipped = payload[3] === "A" ? "B" : "A";
	assertEquals(
		await verifyInviteMailToken(
			`${payload.slice(0, 3)}${flipped}${payload.slice(4)}.${sig}`,
			SECRET,
		),
		null,
	);
	const seatPayload = (await signInviteMailToken("seat_share", MAIL, SECRET))!.split(".")[0];
	assertEquals(
		await verifyInviteMailToken(`${seatPayload}.${sig}`, SECRET),
		null,
		"a kind cannot be swapped",
	);

	for (
		const junk of [null, undefined, "", ".", "a.b.c", "x".repeat(200), `${payload}.`, `.${sig}`]
	) {
		assertEquals(await verifyInviteMailToken(junk, SECRET), null);
	}
});

test("no usable secret — nothing can be signed, and the sender is told before it claims", async () => {
	assertEquals(await inviteMailLinksAvailable(undefined), false);
	assertEquals(await inviteMailLinksAvailable("short"), false);
	assertEquals(await inviteMailLinksAvailable(SECRET), true);
	assertEquals(await signInviteMailToken("project_invitation", MAIL, "short"), null);
	assertEquals(await signInviteMailToken("project_invitation", "not-a-uuid", SECRET), null);
	assertEquals(await verifyInviteMailToken("a.b", undefined), null);
});

test("inviteMailLinks — the two pages and the one-click URL, on the app's origin", () => {
	const links = inviteMailLinks("https://projective.example/some/path", "p4y.s1g");
	assertEquals(links.stop, "https://projective.example/mail/stop?token=p4y.s1g");
	assertEquals(
		links.wrongRecipient,
		"https://projective.example/mail/wrong-recipient?token=p4y.s1g",
	);
	assertEquals(links.oneClick, "https://projective.example/api/comms/invite-mail?token=p4y.s1g");
	assertEquals(inviteMailHeaders(links), {
		"List-Unsubscribe": "<https://projective.example/api/comms/invite-mail?token=p4y.s1g>",
		"List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
	});
});

test("the kinds and reasons are one list here, in the Zod schema and in the table's CHECKs", () => {
	const sql = readFileSync(
		new URL("../../../../supabase/migrations/00000016_tables_comms.sql", import.meta.url),
		"utf8",
	);
	const listed = (name: string) => {
		const match = new RegExp(`${name} CHECK \\(\\w+ IN \\(([^)]*)\\)\\)`).exec(sql);
		assert(match, `${name} is gone or renamed`);
		return match[1].split(",").map((v) => v.trim().replace(/^'|'$/g, "")).sort();
	};
	assertEquals(listed("ck_invite_mail_opt_outs_kind"), [...InviteMailKind.options].sort());
	assertEquals(Object.keys(INVITE_MAIL_KINDS).sort(), [...InviteMailKind.options].sort());
	assertEquals(
		listed("ck_invite_mail_opt_outs_reason"),
		[...InviteMailOptOutReason.options].sort(),
	);
});

test("inviteMailWhyLines — who, what, no account, then the stop and the report", () => {
	const links = inviteMailLinks("https://projective.example", "t.k");
	const lines = inviteMailWhyLines({ inviter: "Helia Moreno", what: "Brand refresh", links });
	const text = lines.join("\n");
	assert(text.startsWith("Why you're getting this\n"));
	assert(
		text.includes(
			"Helia Moreno entered this address on Projective to invite you to Brand refresh.",
		),
	);
	assert(text.includes("has not made an account for you"));
	assert(
		text.indexOf(links.stop) < text.indexOf(links.wrongRecipient),
		"stop first, then the report",
	);
	assert(!/password|verify your/i.test(text), "asks for nothing");
});
