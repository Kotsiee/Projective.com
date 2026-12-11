import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import type { MailMessage } from "../mail/transport.ts";
import { type SeatLinkMailRow, seatLinkMessage } from "../mail/seat-link-mailer.ts";
import { SeatLinkMailService } from "./SeatLinkMailService.ts";

const ROW: SeatLinkMailRow = {
	mail_id: "m1",
	email: "new.person@example.com",
	code: "s-" + "a".repeat(24),
	sponsor_name: "Helia Moreno",
	cohort_name: "Spring cohort",
	listing_title: "Colour for illustrators",
	first_start: "2027-01-12T18:00:00Z",
};

function sweep(rows: SeatLinkMailRow[], outcome: "sent" | "logged" | "unavailable") {
	const finished: Record<string, unknown>[] = [];
	const sent: MailMessage[] = [];
	const lines: string[] = [];
	const run = SeatLinkMailService.sendDue(25, {
		appUrl: "https://projective.example/",
		door: (name, args) => {
			if (name === "finish_seat_link_mail") finished.push(args);
			return Promise.resolve({ data: name === "claim_seat_link_mail" ? rows : null, error: null });
		},
		deliver: (message, _what, devLine) => {
			sent.push(message);
			lines.push(devLine);
			return Promise.resolve(outcome);
		},
	});
	return { run, finished, sent, lines };
}

Deno.test("sendDue — each claimed seat link is mailed to its address and finished as sent", async () => {
	const { run, finished, sent } = sweep([ROW], "sent");
	assertEquals((await run).data, { sent: 1, failed: 0 });
	assertEquals(finished, [{ p_mail: "m1", p_sent: true }]);
	assertEquals(sent[0].to, ROW.email);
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

Deno.test("sendDue — a refused claim sends nothing and says so", async () => {
	const result = await SeatLinkMailService.sendDue(25, {
		appUrl: "https://projective.example",
		door: () => Promise.resolve({ data: null, error: { message: "boom" } }),
		deliver: () => Promise.resolve("sent"),
	});
	assertEquals(result.ok, false);
});

Deno.test("the message names the buyer, the listing, the first session and the link, and says it is the only one", () => {
	const m = seatLinkMessage(ROW, "https://projective.example");
	assertEquals(m.subject, "Helia Moreno shared a seat with you on Projective");
	assertStringIncludes(
		m.text,
		"Helia Moreno booked Colour for illustrators (Spring cohort) on Projective",
	);
	assertStringIncludes(m.text, "The first session starts Tuesday 12 January 2027, 18:00 UTC.");
	assertStringIncludes(m.text, `https://projective.example/invite/${ROW.code}`);
	assertStringIncludes(m.text, "this is the only email about this seat");
});

Deno.test("the message stands without the names a person wrote, or a first session", () => {
	const m = seatLinkMessage(
		{ ...ROW, sponsor_name: null, listing_title: null, cohort_name: null, first_start: null },
		"https://projective.example",
	);
	assertEquals(m.subject, "Someone shared a seat with you on Projective");
	assertStringIncludes(m.text, "Someone booked a group session on Projective");
	assert(!m.text.includes("The first session starts"));
});
