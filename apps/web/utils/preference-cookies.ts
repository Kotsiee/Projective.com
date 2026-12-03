/**
 * preference-cookies — the names of the display-preference cookies the server reads and the client
 * writes (Decision #674). Import-free on purpose: `currency-state.ts` is in every page's JavaScript
 * through `CurrencyBridge`, and `currency-resolution.ts` reads the locale tables, so neither may pull
 * the other in just to agree on a name. Each is year-long, `SameSite=Lax`, script-readable and listed
 * in the Cookie Policy's "Cookies that remember your choices".
 */

/** The device's chosen display currency. */
export const CURRENCY_COOKIE = "pj.currency";

/** The device's chosen formatting locale. */
export const LOCALE_COOKIE = "pj.locale";

/**
 * The country this browser suggested (time zone first, then languages): a hint, never a choice,
 * written by `CurrencyBridge` only when the request had nothing better. ISO 3166-1 alpha-2.
 */
export const REGION_COOKIE = "pj.region";

/** The Dev Context Switcher's simulated request country (`requestCountry`); read only in development. */
export const GEO_SIM_COOKIE = "pj.dev.geo";
