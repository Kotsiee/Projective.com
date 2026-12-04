import { assert, assertEquals, assertStrictEquals, assertThrows } from "@std/assert";
import {
	FINANCIAL_REFUSAL_ERROR,
	FINANCIAL_REFUSAL_MESSAGE,
	type PiiCategory,
	type ProfanityMatch,
} from "@projective/types/comms";
import { preEngagementChat, PrivateZoneError } from "../moderation/sightengine.ts";
import {
	hostedProfanity,
	maskSendProfanity,
	type ProfanityPorts,
	screenSend,
	type SendScreenPorts,
} from "./send-screen.ts";

/** Ports that answer `held` and record every phase question and count. */
function ports(held: boolean | Error) {
	const calls = { phase: 0, counts: [] as PiiCategory[][] };
	const p: SendScreenPorts = {
		phase: () => {
			calls.phase++;
			return held instanceof Error ? Promise.reject(held) : Promise.resolve(held);
		},
		count: (categories) => {
			calls.counts.push([...categories]);
			return Promise.resolve();
		},
	};
	return { p, calls };
}

Deno.test("inside the phase, a contact detail is refused with a 422 naming it, and counted once", async () => {
	const { p, calls } = ports(true);
	const refusal = await screenSend("call me on 07700 900123 or me@example.com", p);
	assertEquals(refusal?.status, 422);
	assertEquals(
		refusal?.message,
		"Email addresses and phone numbers can't be shared until the project is complete.",
	);
	assertEquals(refusal?.errors, { text: "contact_details" });
	assertEquals(calls.counts, [["email", "phone"]]);
});

Deno.test("the refusal carries categories only, never the text", async () => {
	const { p } = ports(true);
	const refusal = await screenSend("me＠example.com", p);
	assert(!JSON.stringify(refusal).includes("example"));
});

Deno.test("outside the phase the same text goes on, uncounted", async () => {
	const { p, calls } = ports(false);
	assertEquals(await screenSend("call me on 07700 900123", p), null);
	assertEquals(calls.phase, 1);
	assertEquals(calls.counts, []);
});

Deno.test("a clean message never asks the phase", async () => {
	const { p, calls } = ports(true);
	assertEquals(await screenSend("Delivered 2026-10-29, looks great", p), null);
	assertEquals(await screenSend("   ", p), null);
	assertEquals(calls.phase, 0);
});

Deno.test("a failed phase lookup fails open: Tier 2 masks what reaches the table", async () => {
	const { p, calls } = ports(new Error("network"));
	assertEquals(await screenSend("call me on 07700 900123", p), null);
	assertEquals(calls.counts, []);
});

Deno.test("a failed count does not lift the refusal", async () => {
	const refusal = await screenSend("call me on 07700 900123", {
		phase: () => Promise.resolve(true),
		count: () => Promise.reject(new Error("ops down")),
	});
	assertEquals(refusal?.status, 422);
});

// #region Financial details (Decision #683)
Deno.test("bank details are refused in every phase, without asking it, and counted", async () => {
	for (const held of [true, false]) {
		const { p, calls } = ports(held);
		for (
			const text of [
				"Bank Details: 01-04-35 32644353",
				"Sort code 010435",
				"Account number 32644353",
			]
		) {
			const refusal = await screenSend(text, p);
			assertEquals(refusal?.status, 422, text);
			assertEquals(refusal?.message, FINANCIAL_REFUSAL_MESSAGE);
			assertEquals(refusal?.errors, { text: FINANCIAL_REFUSAL_ERROR });
			assertEquals(refusal?.details, { categories: "bank_account" });
		}
		assertEquals(calls.phase, 0);
		assertEquals(calls.counts, [["bank_account"], ["bank_account"], ["bank_account"]]);
	}
});

Deno.test("a social handle is refused only inside the phase", async () => {
	for (const text of ["IG: ahmed.kotwal", "Twitter: ahmed.k"]) {
		const inside = await screenSend(text, ports(true).p);
		assertEquals(inside?.errors, { text: "contact_details" }, text);
		assertEquals(await screenSend(text, ports(false).p), null, text);
	}
});

Deno.test("a financial detail beside a contact one is refused as financial, counted as financial", async () => {
	const { p, calls } = ports(true);
	const refusal = await screenSend("IG: ahmed.kotwal, sort code 01-04-35 32644353", p);
	assertEquals(refusal?.errors, { text: FINANCIAL_REFUSAL_ERROR });
	assertEquals(calls.counts, [["bank_account"]]);
});
// #endregion

// #region The profanity mask (Decision #683)
/** Profanity ports that answer `pre` and record each question. */
function profanity(pre: boolean | Error, hosted?: ProfanityPorts["hosted"]) {
	const calls = { pre: 0 };
	const p: ProfanityPorts = {
		preEngagement: () => {
			calls.pre++;
			return pre instanceof Error ? Promise.reject(pre) : Promise.resolve(pre);
		},
		...(hosted ? { hosted } : {}),
	};
	return { p, calls };
}

const message = (
	text: string,
	delta: { ops: { insert: string; attributes?: { bold: true } }[] } | null = null,
) => ({
	text,
	delta,
	replyToId: null,
});

Deno.test("pre-engagement profanity is stored masked, its formatting respelt over the mask", async () => {
	const input = message("Fucking wanker", {
		ops: [{ insert: "Fucking " }, { insert: "wanker", attributes: { bold: true } }],
	});
	const out = await maskSendProfanity(input, profanity(true).p);
	assertEquals(out.text, "F****** w*****");
	assertEquals(out.delta, {
		ops: [{ insert: "F****** " }, { insert: "w*****", attributes: { bold: true } }],
	});
	assertEquals(out.replyToId, null);
});

Deno.test("after funding, profanity is sent as written", async () => {
	const input = message("Fucking wanker");
	assertStrictEquals(await maskSendProfanity(input, profanity(false).p), input);
});

Deno.test("with hosted moderation off, a clean message never asks the database", async () => {
	const { p, calls } = profanity(true);
	const input = message("Morning! Draft attached.");
	assertStrictEquals(await maskSendProfanity(input, p), input);
	assertEquals(calls.pre, 0);
});

Deno.test("a failed pre-engagement lookup sends as written; the database's list holds", async () => {
	const input = message("oh shit");
	assertStrictEquals(await maskSendProfanity(input, profanity(new Error("down")).p), input);
});

Deno.test("hosted matches mask slang and other languages the list does not hold", async () => {
	const hosted = (text: string): Promise<ProfanityMatch[]> =>
		Promise.resolve([{
			start: text.indexOf("merde"),
			end: text.indexOf("merde") + 4,
			match: "merde",
		}]);
	const out = await maskSendProfanity(
		message("Quelle merde, honestly shit"),
		profanity(true, hosted).p,
	);
	assertEquals(out.text, "Quelle m****, honestly s***");
});

Deno.test("hosted moderation is asked only about a pre-engagement message", async () => {
	let asked = 0;
	const hosted = () => {
		asked++;
		return Promise.resolve([]);
	};
	const input = message("Morning!");
	assertStrictEquals(await maskSendProfanity(input, profanity(false, hosted).p), input);
	assertEquals(asked, 0);
	await maskSendProfanity(input, profanity(true, hosted).p);
	assertEquals(asked, 1);
});

Deno.test("a hosted check that throws leaves the list's mask", async () => {
	const out = await maskSendProfanity(
		message("fuck this"),
		profanity(true, () => Promise.reject(new Error("timeout"))).p,
	);
	assertEquals(out.text, "f*** this");
});
// #endregion

// #region The hosted check's gate and its one target
const CONFIG = { apiUser: "123456", apiSecret: "abcdefghijklmnopqrstuvwx" };

Deno.test("the hosted check exists only while the gate is on with usable credentials", () => {
	assertEquals(hostedProfanity({ gate: false, config: CONFIG }), undefined);
	assertEquals(hostedProfanity({ gate: true, config: null }), undefined);
	assert(hostedProfanity({ gate: true, config: CONFIG }));
});

Deno.test("the hosted check sends rules mode and masks medium, high and discriminatory matches", async () => {
	let form: FormData | null = null;
	const fetch = (_url: string, init: RequestInit) => {
		form = init.body as FormData;
		return Promise.resolve(Response.json({
			status: "success",
			request: { id: "req_1" },
			profanity: {
				matches: [
					{ type: "inappropriate", intensity: "low", match: "damn", start: 0, end: 3 },
					{ type: "insult", intensity: "high", match: "connard", start: 6, end: 12 },
					{ type: "discriminatory", intensity: "low", match: "slurword", start: 14, end: 21 },
				],
			},
		}));
	};
	const check = hostedProfanity({ gate: true, config: CONFIG, fetch });
	const matches = await check!("damn, connard slurword", true);
	assertEquals(matches?.map((m) => m.match), ["connard", "slurword"]);
	const sent = form as unknown as FormData;
	assertEquals(sent.get("mode"), "rules");
	assertEquals(sent.get("categories"), "profanity");
	assert(String(sent.get("lang")).split(",").includes("en"));
});

Deno.test("a hosted failure answers null, never a verdict", async () => {
	const fetch = () =>
		Promise.resolve(
			Response.json({ status: "failure", error: { type: "usage_limit", code: 33 } }, {
				status: 429,
			}),
		);
	const check = hostedProfanity({ gate: true, config: CONFIG, fetch });
	assertEquals(await check!("connard", true), null);
});

Deno.test("a message that is not pre-engagement has no target to be sent under", () => {
	assertThrows(() => preEngagementChat(false), PrivateZoneError);
});
// #endregion
