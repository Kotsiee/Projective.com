import {
	DEFAULT_LOCALE,
	displayCurrencyForRegion,
	isDisplayCurrency,
	PLATFORM_BASE_CURRENCY,
} from "@projective/types/finance";
import { acceptLanguageTags, preferenceHints, toSupportedLocale } from "@projective/types/org";
import { CURRENCY_COOKIE, LOCALE_COOKIE, REGION_COOKIE } from "./preference-cookies.ts";

/**
 * currency-resolution — which currency and locale a request's money is drawn in, as one pure function
 * of what the request carries (Decision #674). `currency-context.ts` is the I/O around it (the cookie
 * jar, the rate table, the ambient scope); this module holds only the order, so a test can walk it.
 *
 * ## The order (GBP-first)
 *
 * 1. **`account`**: a signed-in viewer's stored preference, the JWT claim (`custom_access_token_hook`
 *    from `org.user_preferences`). The truth for that person on every device.
 * 2. **`choice`**: the `pj.currency` cookie, a choice made on this device (the footer, the checkout
 *    band, Settings).
 * 3. **`geo`**: the country the edge saw the request come from (`x-vercel-ip-country`, `cf-ipcountry`,
 *    `x-country-code`; in development the Dev Context Switcher's `requestCountry`). Where someone is
 *    says more about their money than the language their browser was installed in: most of the world
 *    browses in `en-US`.
 * 4. **`browser`**: the `pj.region` cookie, the country this browser's time zone and languages
 *    suggested on an earlier visit (`preferenceHints`, written by `CurrencyBridge`). The server has no
 *    time zone of its own, so this is how the first byte of the next visit learns it.
 * 5. **`language`**: the first `Accept-Language` tag that names a region (`en-US` → USD). A bare
 *    language never picks a currency (Decision #207).
 * 6. **`default`**: the platform base, GBP.
 *
 * A step that names a country with no offerable currency (`BR`) answers nothing, and the next step is
 * asked. A cookie that names no offerable currency is ignored, never snapped to GBP, for the same
 * reason. The locale has a shorter order: the account's, the `pj.locale` cookie, then `en-GB`. A guest
 * is never given a formatting locale they did not pick.
 *
 * Presentation only: nothing here decides what anyone is charged (a plan is billed in GBP, a buyer in
 * their billing country's currency, Decision #435).
 */

// #region Cookies and headers
export {
	CURRENCY_COOKIE,
	GEO_SIM_COOKIE,
	LOCALE_COOKIE,
	REGION_COOKIE,
} from "./preference-cookies.ts";

/** The edge headers that carry the request's country, in the order they are trusted. */
export const GEO_COUNTRY_HEADERS = [
	"x-vercel-ip-country",
	"cf-ipcountry",
	"x-country-code",
] as const;

/**
 * Codes an edge sends for "no country": Cloudflare's `XX` (unknown) and `T1` (Tor), and the CLDR
 * `ZZ`. They carry no region, so they read as absent.
 */
const NO_COUNTRY: ReadonlySet<string> = new Set(["XX", "T1", "ZZ"]);

/** A two-letter country code from an untrusted string, upper-cased, or `undefined`. */
export function toCountryCode(raw: string | null | undefined): string | undefined {
	const code = raw?.trim().toUpperCase();
	if (!code || !/^[A-Z]{2}$/.test(code) || NO_COUNTRY.has(code)) return undefined;
	return code;
}

/**
 * The request's country from the first edge header that names one. A client can send these headers
 * itself where no edge strips them; that is harmless here, because all it can change is how its own
 * figures are drawn.
 */
export function requestCountry(headers: Headers): string | undefined {
	for (const name of GEO_COUNTRY_HEADERS) {
		const code = toCountryCode(headers.get(name));
		if (code) return code;
	}
	return undefined;
}
// #endregion

// #region Development simulation
/** The countries the Dev Context Switcher's `requestCountry` axis offers, `auto` being the real edge. */
export const GEO_SIM_COUNTRIES = ["auto", "GB", "US", "DE", "CA", "AU", "IN", "BR"] as const;
export type GeoSim = typeof GEO_SIM_COUNTRIES[number];

/** The cookie value for a position, or `null` for `auto` (the cookie is then removed). */
export function encodeGeoSim(sim: GeoSim): string | null {
	return sim === "auto" ? null : sim;
}

/** Read the cookie back; anything unrecognised is `auto`, never trusted. */
export function parseGeoSim(raw: string | null | undefined): GeoSim {
	const code = raw?.trim().toUpperCase();
	return (GEO_SIM_COUNTRIES as readonly string[]).includes(code ?? "") ? code as GeoSim : "auto";
}
// #endregion

// #region Resolution
/** Which step of the order answered the currency. */
export type CurrencySource = "account" | "choice" | "geo" | "browser" | "language" | "default";

/** What a request carries that the order reads. */
export interface PreferenceInputs {
	/** The signed-in viewer's claimed currency and locale; absent for a guest. */
	account?: { displayCurrency?: string; locale?: string };
	/** The request's cookies, by name. */
	cookies: Readonly<Record<string, string | undefined>>;
	/** The request's headers. */
	headers: Headers;
	/** A development-only stand-in for the edge's country (`auto` reads the headers). */
	simulatedCountry?: GeoSim;
}

/** The resolved presentation, and the step that answered its currency. */
export interface ResolvedPreferences {
	displayCurrency: string;
	locale: string;
	source: CurrencySource;
}

/** Resolve a request's display currency and locale. Pure and total. */
export function resolveDisplayPreferences(input: PreferenceInputs): ResolvedPreferences {
	return {
		...resolveCurrency(input),
		locale: toSupportedLocale(input.account?.locale) ??
			toSupportedLocale(input.cookies[LOCALE_COOKIE]) ?? DEFAULT_LOCALE,
	};
}

function resolveCurrency(
	input: PreferenceInputs,
): { displayCurrency: string; source: CurrencySource } {
	const claimed = input.account?.displayCurrency;
	if (isDisplayCurrency(claimed)) {
		return { displayCurrency: claimed!.toUpperCase(), source: "account" };
	}

	const chosen = input.cookies[CURRENCY_COOKIE];
	if (isDisplayCurrency(chosen)) {
		return { displayCurrency: chosen!.toUpperCase(), source: "choice" };
	}

	const simulated = input.simulatedCountry && input.simulatedCountry !== "auto"
		? input.simulatedCountry
		: undefined;
	const atEdge = displayCurrencyForRegion(simulated ?? requestCountry(input.headers));
	if (atEdge) return { displayCurrency: atEdge, source: "geo" };

	const suggested = displayCurrencyForRegion(toCountryCode(input.cookies[REGION_COOKIE]));
	if (suggested) return { displayCurrency: suggested, source: "browser" };

	const spoken = preferenceHints(acceptLanguageTags(input.headers.get("accept-language")))
		.displayCurrency;
	if (spoken) return { displayCurrency: spoken, source: "language" };

	return { displayCurrency: PLATFORM_BASE_CURRENCY, source: "default" };
}
// #endregion
