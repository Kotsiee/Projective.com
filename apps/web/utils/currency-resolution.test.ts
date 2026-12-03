import { assertEquals, assertStrictEquals } from "@std/assert";
import {
	CURRENCY_COOKIE,
	encodeGeoSim,
	LOCALE_COOKIE,
	parseGeoSim,
	REGION_COOKIE,
	requestCountry,
	resolveDisplayPreferences,
	toCountryCode,
} from "./currency-resolution.ts";

/**
 * The GBP-first order (Decision #674): account → choice → geo → browser → language → GBP, and the
 * locale's account → cookie → en-GB.
 */

function resolve(
	{ account, cookies = {}, headers = {}, simulatedCountry }: {
		account?: { displayCurrency?: string; locale?: string };
		cookies?: Record<string, string>;
		headers?: Record<string, string>;
		simulatedCountry?: Parameters<typeof parseGeoSim>[0];
	} = {},
) {
	return resolveDisplayPreferences({
		account,
		cookies,
		headers: new Headers(headers),
		simulatedCountry: simulatedCountry ? parseGeoSim(simulatedCountry) : undefined,
	});
}

Deno.test("resolveDisplayPreferences: nothing to go on is GBP and en-GB, never USD", () => {
	assertEquals(resolve(), { displayCurrency: "GBP", locale: "en-GB", source: "default" });
	assertEquals(resolve({ headers: { "accept-language": "en" } }).displayCurrency, "GBP");
});

Deno.test("resolveDisplayPreferences: the edge's country outranks the browser's language", () => {
	const uk = resolve({
		headers: { "x-vercel-ip-country": "GB", "accept-language": "en-US,en;q=0.9" },
	});
	assertEquals(uk, { displayCurrency: "GBP", locale: "en-GB", source: "geo" });
	assertEquals(resolve({ headers: { "cf-ipcountry": "us" } }).displayCurrency, "USD");
	assertEquals(resolve({ headers: { "x-country-code": "DE" } }).displayCurrency, "EUR");
});

Deno.test("resolveDisplayPreferences: a country with no offerable currency asks the next step", () => {
	const brazil = resolve({ headers: { "cf-ipcountry": "BR", "accept-language": "en-AU" } });
	assertEquals([brazil.displayCurrency, brazil.source], ["AUD", "language"]);
	const unknown = resolve({ headers: { "cf-ipcountry": "XX" } });
	assertEquals([unknown.displayCurrency, unknown.source], ["GBP", "default"]);
});

Deno.test("resolveDisplayPreferences: a device choice outranks the edge; the account outranks both", () => {
	const chosen = resolve({
		cookies: { [CURRENCY_COOKIE]: "cad" },
		headers: { "x-vercel-ip-country": "GB" },
	});
	assertEquals([chosen.displayCurrency, chosen.source], ["CAD", "choice"]);
	const account = resolve({
		account: { displayCurrency: "EUR", locale: "de-DE" },
		cookies: { [CURRENCY_COOKIE]: "CAD", [LOCALE_COOKIE]: "en-US" },
	});
	assertEquals(account, { displayCurrency: "EUR", locale: "de-DE", source: "account" });
});

Deno.test("resolveDisplayPreferences: an unknown cookie is ignored, not snapped to GBP", () => {
	const tampered = resolve({
		cookies: { [CURRENCY_COOKIE]: "XYZ" },
		headers: { "x-vercel-ip-country": "US" },
	});
	assertEquals([tampered.displayCurrency, tampered.source], ["USD", "geo"]);
});

Deno.test("resolveDisplayPreferences: the browser's earlier hint outranks Accept-Language", () => {
	const hinted = resolve({
		cookies: { [REGION_COOKIE]: "GB" },
		headers: { "accept-language": "en-US" },
	});
	assertEquals([hinted.displayCurrency, hinted.source], ["GBP", "browser"]);
	const language = resolve({ headers: { "accept-language": "en-US" } });
	assertEquals([language.displayCurrency, language.source], ["USD", "language"]);
});

Deno.test("resolveDisplayPreferences: the simulated country stands in for the edge", () => {
	const simulated = resolve({
		simulatedCountry: "US",
		headers: { "x-vercel-ip-country": "GB" },
	});
	assertEquals([simulated.displayCurrency, simulated.source], ["USD", "geo"]);
	const auto = resolve({ simulatedCountry: "auto", headers: { "x-vercel-ip-country": "GB" } });
	assertStrictEquals(auto.displayCurrency, "GBP");
});

Deno.test("resolveDisplayPreferences: a guest's locale is their choice, else en-GB", () => {
	assertStrictEquals(resolve({ cookies: { [LOCALE_COOKIE]: "en-US" } }).locale, "en-US");
	assertStrictEquals(resolve({ cookies: { [LOCALE_COOKIE]: "xx-YY" } }).locale, "en-GB");
	assertStrictEquals(resolve({ headers: { "accept-language": "en-US" } }).locale, "en-GB");
});

Deno.test("requestCountry: the first header that names a country; Tor and unknown read as none", () => {
	assertStrictEquals(
		requestCountry(new Headers({ "cf-ipcountry": "T1", "x-country-code": "ie" })),
		"IE",
	);
	assertStrictEquals(requestCountry(new Headers()), undefined);
	assertStrictEquals(toCountryCode("GBR"), undefined);
	assertStrictEquals(toCountryCode(" gb "), "GB");
});

Deno.test("geo simulation: auto removes the cookie; anything unknown reads auto", () => {
	assertStrictEquals(encodeGeoSim("auto"), null);
	assertStrictEquals(encodeGeoSim("DE"), "DE");
	assertStrictEquals(parseGeoSim("de"), "DE");
	assertStrictEquals(parseGeoSim("FR"), "auto");
	assertStrictEquals(parseGeoSim(undefined), "auto");
});
