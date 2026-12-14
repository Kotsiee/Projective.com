import { assert, assertEquals } from "@std/assert";
import { detectPii, hostCategory } from "./pii-detect.ts";
import { PII_FIXTURES } from "./pii.fixtures.ts";
import { maskPii } from "./pii.ts";
import { test } from "@projective/testing";

test("the corpus: Tier 1 refuses exactly the listed categories", () => {
	for (const fixture of PII_FIXTURES) {
		const detection = detectPii(fixture.text);
		assertEquals(detection.categories, [...fixture.categories], fixture.id);
		assertEquals(detection.refused, fixture.categories.length > 0, fixture.id);
	}
});

test("Tier 1 never refuses what the Tier 2 twin would not mask", () => {
	for (const fixture of PII_FIXTURES) {
		const masked = maskPii(fixture.text).categories;
		for (const category of detectPii(fixture.text).categories) {
			assert(masked.includes(category), `${fixture.id}: ${category} refused but not masked`);
		}
	}
});

test("a host is a payment or contact link by its registrable domain, on any public suffix", () => {
	assertEquals(hostCategory("www.paypal.co.uk"), "payment_link");
	assertEquals(hostCategory("cash.app"), "payment_link");
	assertEquals(hostCategory("api.wa.me"), "contact_link");
	assertEquals(hostCategory("example.com"), null);
	assertEquals(hostCategory("mypaypal.com"), null);
	assertEquals(hostCategory("report.pdf"), null);
});

test("an email's domain is the email's, not a link", () => {
	assertEquals(detectPii("hannah@paypal.com").categories, ["email"]);
});

test("detection keeps nothing of the text it read", () => {
	const detection = detectPii("call 07700 900123");
	assertEquals(Object.keys(detection).sort(), ["categories", "refused"]);
	assert(!JSON.stringify(detection).includes("07700"));
});
