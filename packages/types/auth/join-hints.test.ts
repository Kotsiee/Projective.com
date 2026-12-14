import { assertEquals } from "@std/assert";
import { IndividualJoinSchema, EnterpriseJoinSchema } from "./join.ts";
import { test } from "@projective/testing";

const individual = {
	type: "individual",
	intent: "client",
	email: "ada@example.com",
	password: "Correct horse 1",
	firstName: "Ada",
	lastName: "Lovelace",
	username: "ada",
	dob: "1990-03-14",
	acceptTerms: true,
};

const enterprise = {
	type: "enterprise",
	legalName: "Acme Ltd",
	corporateEmail: "owner@acme.example",
	phone: "+44 20 7946 0000",
	address: { street: "1 Acme Way", city: "London", postcode: "EC1A 1AA", country: "GB" },
	employeeTier: "1-50",
	industry: "software",
	password: "Correct horse 1",
	ownerFirstName: "Grace",
	ownerLastName: "Hopper",
	dob: "1980-12-09",
	timeZone: "UTC",
	acceptTerms: true,
};

test("join hints: a supported locale and display currency are kept, canonical", () => {
	const parsed = IndividualJoinSchema.parse({
		...individual,
		locale: "fr_fr",
		displayCurrency: "eur",
	});
	assertEquals(parsed.locale, "fr-FR");
	assertEquals(parsed.displayCurrency, "EUR");
});

test("join hints: unsupported values are dropped, never refused", () => {
	const parsed = IndividualJoinSchema.safeParse({
		...individual,
		locale: "xx-YY",
		displayCurrency: "XYZ",
	});
	assertEquals(parsed.success, true);
	assertEquals(parsed.data?.locale, undefined);
	assertEquals(parsed.data?.displayCurrency, undefined);
});

test("join hints: absent hints leave the account on the defaults", () => {
	const parsed = IndividualJoinSchema.parse(individual);
	assertEquals(parsed.locale, undefined);
	assertEquals(parsed.displayCurrency, undefined);
});

test("join hints: an enterprise owner's hints are read too", () => {
	const parsed = EnterpriseJoinSchema.parse({
		...enterprise,
		locale: "ja-JP",
		displayCurrency: "JPY",
	});
	assertEquals(parsed.locale, "ja-JP");
	assertEquals(parsed.displayCurrency, "JPY");
});
