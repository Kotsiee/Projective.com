import { assertEquals } from "@std/assert";
import {
	FINANCIAL_REFUSAL_ERROR,
	FINANCIAL_REFUSAL_MESSAGE,
	PII_CATEGORIES,
	PII_CONTACT_CATEGORIES,
	PII_FINANCIAL_CATEGORIES,
	PII_REFUSAL_ERROR,
} from "./pii.ts";
import {
	inspectOutboundMessage,
	type OutboundContext,
	PREFLIGHT_CONTEXT,
	respellRuns,
} from "./outbound.ts";
import { test } from "@projective/testing";

const PROTECTED: OutboundContext = { contactProtected: true, preEngagement: false };
const UNLOCKED: OutboundContext = { contactProtected: false, preEngagement: false };
const FIRST_CONTACT: OutboundContext = { contactProtected: true, preEngagement: true };
const FUNDED: OutboundContext = { contactProtected: true, preEngagement: false };

test("the two kinds split every category, once each", () => {
	assertEquals(
		[...PII_FINANCIAL_CATEGORIES, ...PII_CONTACT_CATEGORIES].sort(),
		[...PII_CATEGORIES].sort(),
	);
});

test("bank details are refused in every phase, the Unlock and the pre-flight included", () => {
	for (const context of [PROTECTED, UNLOCKED, FIRST_CONTACT, PREFLIGHT_CONTEXT]) {
		for (
			const text of [
				"Bank Details: 01-04-35 32644353",
				"Sort code 010435",
				"Account number 32644353",
			]
		) {
			const verdict = inspectOutboundMessage(text, context);
			assertEquals(verdict.action, "block", text);
			if (verdict.action !== "block") continue;
			assertEquals(verdict.reason, "bank_details");
			assertEquals(verdict.error, FINANCIAL_REFUSAL_ERROR);
			assertEquals(verdict.message, FINANCIAL_REFUSAL_MESSAGE);
			assertEquals(verdict.categories, ["bank_account"]);
		}
	}
});

test("a payment handle, card or IBAN is financial too", () => {
	for (const text of ["Venmo: hannah-cole", "4111 1111 1111 1111", "GB82WEST12345698765432"]) {
		const verdict = inspectOutboundMessage(text, UNLOCKED);
		assertEquals(verdict.action === "block" && verdict.reason, "bank_details", text);
	}
});

test("a social handle is refused only in the protected phase", () => {
	for (const text of ["IG: ahmed.kotwal", "Twitter: ahmed.k"]) {
		const held = inspectOutboundMessage(text, PROTECTED);
		assertEquals(held.action === "block" && held.reason, "off_platform_contact", text);
		assertEquals(held.action === "block" && held.error, PII_REFUSAL_ERROR, text);
		assertEquals(inspectOutboundMessage(text, UNLOCKED), { action: "allow", text, masked: false });
		assertEquals(inspectOutboundMessage(text, PREFLIGHT_CONTEXT).action, "allow");
	}
});

test("a financial detail beside a contact one answers with the financial sentence", () => {
	const verdict = inspectOutboundMessage("IG: ahmed.kotwal, sort code 01-04-35", PROTECTED);
	assertEquals(verdict.action === "block" && verdict.reason, "bank_details");
	assertEquals(verdict.action === "block" && verdict.categories, ["bank_account"]);
});

test("profanity sends: masked before an engagement is funded, as written after", () => {
	assertEquals(inspectOutboundMessage("Fucking wanker", FIRST_CONTACT), {
		action: "allow",
		text: "F****** w*****",
		masked: true,
	});
	assertEquals(inspectOutboundMessage("Fucking wanker", FUNDED), {
		action: "allow",
		text: "Fucking wanker",
		masked: false,
	});
});

test("runs are respelt over a mask by code point, keeping their marks; a length mismatch is null", () => {
	const runs = [{ insert: "🙂 Fucking " }, { insert: "wanker", attributes: { bold: true } }];
	assertEquals(respellRuns(runs, "🙂 F****** w*****"), [
		{ insert: "🙂 F****** " },
		{ insert: "w*****", attributes: { bold: true } },
	]);
	assertEquals(respellRuns(runs, "too short"), null);
});

test("the send door's link-aware categories are used when it passes them", () => {
	const verdict = inspectOutboundMessage("see the link", UNLOCKED, ["payment_link"]);
	assertEquals(verdict.action === "block" && verdict.categories, ["payment_link"]);
});
