import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import type { MailMessage } from "../mail/transport.ts";
import { inviteMailLinks } from "../mail/invite-mail-notice.ts";
import { type SeatLinkMailRow, seatLinkMessage } from "../mail/seat-link-mailer.ts";
import { type SeatLinkMailDeps, SeatLinkMailService } from "./SeatLinkMailService.ts";

const ROW: SeatLinkMailRow = {
	mail_id: "m1",
	email: "new.person@example.com",
	code: "s-" + "a".repeat(24),
	sponsor_name: "Helia Moreno",
	cohort_name: "Spring cohort",
	listing_title: "Colour for illustrators",
	first_start: "2027-01-12T18:00:00Z",
};

const LINKS = inviteMailLinks("https://projective.example", "tok-m1");

function sweep(
	rows: SeatLinkMailRow[],
	outcome: "sent" | "logged" | "unavailable",
	over: Partial<SeatLinkMailDeps> = {},
) {
	const finished: Record<string, unknown>[] = [];
	const claimed: Record<string, unknown>[] = [];
	const sent: MailMessage[] = [];
	const lines: string[] = [];
	const run = SeatLinkMailService.sendDue(25, {
		appUrl: "https://projective.example/",
		door: (name, args) => {
			if (name === "finish_seat_link_mail") finished.push(args);
			if (name === "claim_seat_link_mail") claimed.push(args);
			return Promise.resolve({ data: name === "claim_seat_link_mail" ? rows : null, error: null });
		},
		deliver: (message, _what, devLine) => {
			sent.push(message);
			lines.push(devLine);
			return Promise.resolve(outcome);
		},
		linksAvailable: () => Promise.resolve(true),
		sign: (mailId) => Promise.resolve(`tok-${mailId}`),
		...over,
	});
	return { run, finished, claimed, sent, lines };
}

Deno.test("sendDue — each claimed seat link is mailed to its address and finished as sent", async () => {
	const { run, finished, sent } = sweep([ROW], "sent");
	assertEquals((await run).data, { sent: 1, failed: 0 });
	assertEquals(finished, [{ p_mail: "m1", p_sent: true }]);
	assertEquals(sent[0].to, ROW.email);
});

Deno.test("sendDue — each mail carries the links signed for its own row", async () => {
	const { run, sent } = sweep([ROW], "sent");
	await run;
	assertStringIncludes(sent[0].text, "https://projective.example/mail/stop?token=tok-m1");
	assertStringIncludes(sent[0].text, "https://projective.example/mail/wrong-recipient?token=tok-m1");
	assertEquals(
		sent[0].headers?.["List-Unsubscribe"],
		"<https://projective.example/api/comms/invite-mail?token=tok-m1>",
	);
});

Deno.test("sendDue — the development console counts as delivered and shows the link", async () => {
	const { run, lines } = sweep([ROW], "logged");
	await run;
	assert(lines[0].includes(`https://projective.example/invite/${ROW.code}`));
});

Deno.test("sendDue — what could not go is finished unsent, to be tried again", async () => {
	const { run, finished } = sweep([ROW], "unavailable");
	assertEquals((await run).data, { sent: 0, failed: 1 });
	assertEquals(finished, [{ p_mail: "m1", p_sent: false }]);
});

Deno.test("sendDue — with no key to sign the links nothing is claimed and the run answers 503", async () => {
	const { run, claimed, sent } = sweep([ROW], "sent", { linksAvailable: () => Promise.resolve(false) });
	const result = await run;
	assertEquals([result.ok, result.status], [false, 503]);
	assertEquals([claimed.length, sent.length], [0, 0]);
});

Deno.test("sendDue — a row whose links cannot be signed is finished unsent, never mailed bare", async () => {
	const { run, finished, sent } = sweep([ROW], "sent", { sign: () => Promise.resolve(null) });
	assertEquals((await run).data, { sent: 0, failed: 1 });
	assertEquals(finished, [{ p_mail: "m1", p_sent: false }]);
	assertEquals(sent.length, 0);
});

Deno.test("sendDue — a refused claim sends nothing and says so", async () => {
	const result = await SeatLinkMailService.sendDue(25, {
		appUrl: "https://projective.example",
		door: () => Promise.resolve({ data: null, error: { message: "boom" } }),
		deliver: () => Promise.resolve("sent"),
		linksAvailable: () => Promise.resolve(true),
		sign: () => Promise.resolve("tok"),
	});
	assertEquals(result.ok, false);
});

Deno.test("the message names the buyer, the listing, the first session and the link, and says it is the only one", () => {
	const m = seatLinkMessage(ROW, "https://projective.example", LINKS);
	assertEquals(m.subject, "Helia Moreno shared a seat with you on Projective");
	assertStringIncludes(
		m.text,
		"Helia Moreno booked Colour for illustrators (Spring cohort) on Projective",
	);
	assertStringIncludes(m.text, "The first session starts Tuesday 12 January 2027, 18:00 UTC.");
	assertStringIncludes(m.text, `https://projective.example/invite/${ROW.code}`);
	assertStringIncludes(m.text, "this is the only email about this seat");
});

Deno.test("the message ends by saying why it came, with both links and the one-click headers", () => {
	const m = seatLinkMessage(ROW, "https://projective.example", LINKS);
	assertStringIncludes(
		m.text,
		"Helia Moreno entered this address on Projective to invite you to a seat on Colour for illustrators.",
	);
	assert(m.text.indexOf("Why you're getting this") > m.text.indexOf("the only email about this seat"));
	assertStringIncludes(m.text, LINKS.stop);
	assertStringIncludes(m.text, LINKS.wrongRecipient);
	assertEquals(m.headers?.["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
});

Deno.test("the message stands without the names a person wrote, or a first session", () => {
	const m = seatLinkMessage(
		{ ...ROW, sponsor_name: null, listing_title: null, cohort_name: null, first_start: null },
		"https://projective.example",
		LINKS,
	);
	assertEquals(m.subject, "Someone shared a seat with you on Projective");
	assertStringIncludes(m.text, "Someone booked a group session on Projective");
	assertStringIncludes(m.text, "to invite you to a seat on a group session.");
	assert(!m.text.includes("The first session starts"));
});
