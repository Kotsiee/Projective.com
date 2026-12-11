import {
	bootstrapCurrency,
	type CurrencyRateTable,
	displayCurrency,
	displayLocale,
	estimateNoteItems,
	formatMoney,
	fxTable,
	moneyEstimate,
	type MoneyValue,
	originText,
	projectMoney,
	resolveRate,
	setDisplayCurrency,
	setRateTable,
	splitMoney,
	spokenMoneyLabel,
} from "@projective/ui/display/money";
import { toDisplayCurrency } from "@projective/types/finance";
import { LocalKeys, writeStored } from "@web/utils/storage-keys.ts";
import { CURRENCY_COOKIE, LOCALE_COOKIE, REGION_COOKIE } from "@web/utils/preference-cookies.ts";
import { CurrencyService } from "@web/features/shell/core/CurrencyService.ts";

/**
 * currency-state — the app-side half of the money-presentation layer.
 *
 * The store itself lives in `@projective/ui/display` (portable, signals only). This module owns the
 * three things the store deliberately does not: **persistence**, **the server round-trip**, and the
 * **DOM sweep** that keeps server-rendered figures in step with reactive ones.
 *
 * ## Why a DOM sweep exists at all
 *
 * A signal re-renders every figure inside a hydrated island for free. But a great many money figures
 * on this platform are rendered by *server components* — an Explore card, a catalogue row, a summary
 * plate — which have no island of their own and therefore no way to re-render. Making each of them an
 * island to solve this would mean hundreds of hydration roots on a feed page, which is a real cost
 * paid on every page load to serve an interaction most viewers use once.
 *
 * So: reactive instances re-render themselves (and flag `data-money-live` on mount to say so), and
 * this sweep rewrites the rest from their own `data-money-*` attributes. Both paths call the SAME
 * `projectMoney`, so a swept figure and a re-rendered one beside it cannot disagree.
 *
 * The sweep never touches a Preact-owned node. That is not a nicety: mutating the DOM under a
 * hydrated component desynchronises it from the VDOM, and the next unrelated re-render would silently
 * restore the old currency.
 */

// #region Persistence
/*
 * The cookies the SERVER reads to paint the first byte (`@web/utils/currency-resolution.ts`). Their
 * names live in the import-free `preference-cookies.ts`: the resolver reads the locale tables, and
 * this module is in every page's JavaScript through `CurrencyBridge`.
 */

/** One year, in seconds — a display preference should outlive a browsing session comfortably. */
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/**
 * Persist the choice where the SERVER can see it.
 *
 * `localStorage` alone is not enough and never was: SSR cannot read it, so a page load would paint
 * every price in the platform base and only correct itself after hydration. The cookie is what makes
 * the first byte right. It is deliberately NOT HttpOnly — it carries no authority, only a formatting
 * preference, and the client half needs to write it. `SameSite=Lax` keeps it off cross-site requests.
 */
function persistCurrency(code: string): void {
	writeStored("local", LocalKeys.DISPLAY_CURRENCY, code);
	writeCookie(CURRENCY_COOKIE, code);
}

/** A year-long, `SameSite=Lax`, script-readable preference cookie; nothing on the server. */
function writeCookie(name: string, value: string): void {
	if (typeof document === "undefined") return;
	document.cookie = `${name}=${
		encodeURIComponent(value)
	}; path=/; max-age=${COOKIE_MAX_AGE}; samesite=lax`;
}
// #endregion

// #region The browser's hint
/**
 * Apply what this browser says about where its reader is (Decision #674), once, when the server had
 * only a language tag or nothing to go on (`CurrencyBridge` checks the `source`).
 *
 * `preferenceHints` reads the time zone first and the languages second, the same reading sign-up uses
 * (Decision #207), so a reader in London whose browser was installed in `en-US` is told GBP, not USD.
 * The country goes into the `pj.region` cookie, so the next visit's first byte is right without this
 * step. If its currency differs from what SSR painted, and the reader has not switched since, the
 * store moves to it and the bridge's sweep re-projects the page. It is never written as a choice
 * (`pj.currency`): that cookie is the reader's alone.
 *
 * The locale tables load lazily, so a page whose server already knew pays nothing for this.
 */
export async function applyBrowserRegionHint(served: string): Promise<void> {
	if (typeof navigator === "undefined" || typeof document === "undefined") return;
	const { preferenceHints } = await import("@projective/types/org");
	const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	const languages = navigator.languages?.length ? navigator.languages : [navigator.language];
	const hints = preferenceHints(languages, zone);
	if (!hints.country) return;
	writeCookie(REGION_COOKIE, hints.country);
	const code = hints.displayCurrency;
	if (code && code !== served && displayCurrency.peek() === served) setDisplayCurrency(code);
}
// #endregion

// #region Bootstrap
/** Seed the shared store from the values SSR resolved. Idempotent; safe from more than one island. */
export function bootstrapCurrencyFromSsr(
	init: { displayCurrency: string; locale: string; table: CurrencyRateTable | null },
): void {
	bootstrapCurrency(init);
}
// #endregion

// #region The DOM sweep
/**
 * Re-project every server-rendered money figure in the document into `code`.
 *
 * Reads each node's IMMUTABLE origin off its own `data-money-*` attributes rather than parsing the
 * text it currently shows. That is the difference between converting the original amount every time
 * and converting a conversion — the latter compounds a rounding error on each switch, so a viewer who
 * flipped GBP → EUR → GBP would land somewhere near, but not on, the price they started at.
 */
export function reprojectServerMoney(
	code: string,
	locale: string,
	table: CurrencyRateTable | null,
): void {
	if (typeof document === "undefined") return;
	const nodes = document.querySelectorAll<HTMLElement>(
		"[data-money]:not([data-money-live]):not([data-money-masked])",
	);

	for (const node of nodes) {
		const minor = Number.parseInt(node.dataset.moneyMinor ?? "", 10);
		const currency = (node.dataset.moneyCurrency ?? "").toUpperCase();
		if (!Number.isFinite(minor) || currency.length !== 3) continue;

		const amountEl = node.querySelector<HTMLElement>(".ui-money__amount");
		if (!amountEl) continue;

		// The sign is presentational and belongs to the caller, not to the amount — preserve it across
		// the rewrite rather than re-deriving it (a converted figure has no sign of its own).
		const signEl = amountEl.querySelector<HTMLElement>(".ui-money__sign");
		const sign = signEl?.textContent ?? "";

		// `display` must be a REAL formatted string, not a placeholder. `projectMoney`'s first branch —
		// "the target is already the currency this figure is in" — returns `display` verbatim, by
		// design, so that a server-converted figure is never silently re-derived from a client table.
		// Seeding `""` here therefore blanked every figure the moment a viewer switched TO the origin
		// currency (measured: USD went empty). The node's own truth in its own currency is exactly
		// `formatMoney(minor, currency, locale)`, so that is what gets passed.
		const excluded = (node.dataset.moneyExcluded ?? "").split(" ").filter(Boolean);
		const value: MoneyValue = {
			minor,
			currency,
			display: formatMoney(minor, currency, locale),
			origin: null,
			// A total's own marks, as `MoneyView` wrote them, so the re-projection is marked as it was.
			estimated: node.dataset.moneyEstimated === "1",
			asOf: node.dataset.moneyAsOf ?? null,
			stale: node.dataset.moneyStale === "1",
			excluded,
		};
		const projected = projectMoney(value, code, locale, table);
		const estimate = moneyEstimate(value, projected);

		/*
		 * Rebuild the SAME part structure `MoneyView` renders (symbol / major / minor / suffix), not a
		 * bare text node.
		 *
		 * The minor units are styled a step smaller and raised, and that styling hangs off
		 * `.ui-money__minor`. Writing the whole projected string as one text node would silently strip
		 * the treatment from every SERVER-rendered figure the moment a viewer changed currency — while
		 * the hydrated figure beside it, which re-renders through the component, kept it. Two
		 * typographies for the same kind of number, appearing only after an interaction, is exactly
		 * the class of divergence this sweep exists to prevent.
		 */
		amountEl.textContent = "";
		if (estimate.estimated) {
			const approx = document.createElement("span");
			approx.className = "ui-money__approx";
			approx.textContent = "≈";
			amountEl.append(approx);
		}
		if (sign) {
			const span = document.createElement("span");
			span.className = "ui-money__sign";
			span.textContent = sign;
			amountEl.append(span);
		}
		const parts = splitMoney(projected.display, projected.currency);
		const part = (cls: string, text: string) => {
			const span = document.createElement("span");
			span.className = cls;
			span.textContent = text;
			return span;
		};
		if (parts.symbol) amountEl.append(part("ui-money__symbol", parts.symbol));
		amountEl.append(part("ui-money__major", parts.major));
		if (parts.minor) amountEl.append(part("ui-money__minor", parts.minor));
		if (parts.suffix) amountEl.append(part("ui-money__symbol", parts.suffix));

		const wantOrigin = projected.origin !== null && node.dataset.moneyHideOrigin !== "1";
		let originEl = node.querySelector<HTMLElement>(".ui-money__origin");
		if (wantOrigin) {
			if (!originEl) {
				originEl = document.createElement("span");
				originEl.className = "ui-money__origin ui-money__num";
				originEl.setAttribute("aria-hidden", "true");
				amountEl.after(originEl);
			}
			originEl.textContent = `(${originText(projected.origin!)})`;
		} else {
			originEl?.remove();
		}
		node.classList.toggle("ui-money--estimate", estimate.estimated);
		writeEstimateNote(node, originEl?.isConnected ? originEl : amountEl, estimate, locale);

		const label = spokenMoneyLabel(
			projected.display,
			wantOrigin ? projected.origin : null,
			projected.rate,
			estimate,
			locale,
			sign || null,
		);
		const srEl = node.querySelector<HTMLElement>(".ui-visually-hidden");
		if (srEl) srEl.textContent = label;
		if (wantOrigin || estimate.estimated || excluded.length > 0) node.title = label;
		else node.removeAttribute("title");
	}
}

/**
 * Rebuild a swept figure's estimate note exactly as `MoneyView` renders it: a `.ui-money__note` span
 * holding a `MetaLine` of tabular items joined by an `aria-hidden` middot, after the origin (or the
 * amount), in the form its size takes. Removed when there is nothing to say or the caller hid it.
 */
function writeEstimateNote(
	node: HTMLElement,
	after: HTMLElement,
	estimate: ReturnType<typeof moneyEstimate>,
	locale: string,
): void {
	const size = node.dataset.moneySize ?? "body";
	const form = size === "hero" || size === "figure" || size === "key" ? "line" : "inline";
	const items = node.dataset.moneyHideNote === "1" ? [] : estimateNoteItems(estimate, locale, form);
	const existing = node.querySelector<HTMLElement>(".ui-money__note");
	if (items.length === 0) {
		existing?.remove();
		return;
	}
	const note = document.createElement("span");
	note.className = "ui-money__note";
	note.setAttribute("aria-hidden", "true");
	const line = document.createElement("span");
	line.className = "ui-meta-line";
	items.forEach((text, i) => {
		if (i > 0) {
			const sep = document.createElement("span");
			sep.className = "ui-meta-line__sep";
			sep.setAttribute("aria-hidden", "true");
			sep.textContent = "·";
			line.append(sep);
		}
		const item = document.createElement("span");
		item.className = "ui-meta-line__item ui-meta-line__item--tabular";
		item.textContent = text;
		line.append(item);
	});
	note.append(line);
	if (existing) existing.replaceWith(note);
	else after.after(note);
}
// #endregion

// #region Commit
/**
 * Apply a display-currency change end to end.
 *
 * Order matters and is chosen so the viewer never waits on the network for a preference:
 *  1. **Optimistically** move the store + sweep the DOM — every figure on screen updates immediately;
 *  2. persist locally + to the cookie, so a navigation keeps the choice even if step 4 fails;
 *  3. fetch a rate table for the new currency IF the current one cannot price it (rare — the seeded
 *     table covers every offerable currency — but a table narrowed by a provider outage would not);
 *  4. PATCH the durable preference and **reconcile against what the server actually stored**.
 *
 * Step 4 is what makes this honest rather than merely fast: if the write failed, the returned
 * preferences will disagree, and the surface corrects itself rather than showing a currency that will
 * be gone on the next page load. `null` (an unreachable server) leaves the optimistic choice in place
 * — it is still persisted locally and in the cookie, so it is genuinely the viewer's currency for
 * this browser; only the cross-device copy is missing.
 *
 * Returns `true` when the server confirmed the change. A guest (`account: false`, Decision #674) has no
 * account to save to: steps 1–3 run, step 4 is skipped rather than answered with a 401, and the device
 * copy IS the whole of the choice, so it returns `true`.
 */
export async function commitDisplayCurrency(
	requested: string,
	options: { account?: boolean } = {},
): Promise<boolean> {
	const code = toDisplayCurrency(requested);
	const locale = displayLocale.value;

	setDisplayCurrency(code);
	persistCurrency(code);
	reprojectServerMoney(code, locale, fxTable.value);

	// A pair the current table cannot resolve renders in its origin currency — correct, but not what
	// was asked for. Re-base the table once and re-sweep rather than leaving the figure behind.
	const table = fxTable.value;
	if (table && resolveRate(table, table.base, code) === null) {
		const fresh = await CurrencyService.rates(code);
		if (fresh) {
			setRateTable(fresh);
			reprojectServerMoney(code, locale, fresh);
		}
	}

	if (options.account === false) return true;
	const stored = await CurrencyService.setDisplayCurrency(code);
	if (!stored) return false;

	if (stored.displayCurrency.toUpperCase() !== code) {
		// The server stored something else. It wins — it is what the next page load will paint.
		const actual = stored.displayCurrency.toUpperCase();
		setDisplayCurrency(actual);
		persistCurrency(actual);
		reprojectServerMoney(actual, stored.locale || locale, fxTable.value);
		return false;
	}
	return true;
}

/**
 * Apply a formatting-locale change (Decision #674): the `pj.locale` cookie for this device, the
 * account's preference too when there is one (the same `PATCH`, which re-issues the session so the
 * claim follows, Decision #193), then a reload. A locale reaches every server-rendered date and
 * number, not only the money the sweep can redraw, so the page is drawn again rather than patched.
 *
 * Returns `false` when an account save was asked for and refused; the device copy is written either
 * way, and the reload still happens, so the reader sees what this device will show.
 */
export async function commitLocale(
	locale: string,
	options: { account?: boolean } = {},
): Promise<boolean> {
	writeCookie(LOCALE_COOKIE, locale);
	const saved = options.account === false ? true : await CurrencyService.setLocale(locale);
	if (typeof location !== "undefined") location.reload();
	return saved;
}

/** The store's live currency signal, re-exported so an island imports one module rather than two. */
export { displayCurrency, displayLocale, fxTable };
// #endregion
