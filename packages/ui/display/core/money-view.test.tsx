import { assert, assertEquals, assertFalse } from "@std/assert";
import { renderToString } from "npm:preact-render-to-string@^6.7.0";
import type { ComponentChildren } from "preact";
import { MoneyView } from "./money-view.tsx";
import {
	ScreenShareContext,
	setAmbientScreenShareResolver,
} from "../../utils/core/screen-share.ts";
import type { MoneyValue } from "./currency-store.ts";

const CONVERTED: MoneyValue = {
	minor: 123456,
	currency: "GBP",
	display: "£1,234.56",
	origin: { minor: 140078, currency: "EUR", display: "€1,400.78", fxRate: 0.8813 },
};

function shared(children: ComponentChildren, active: boolean): string {
	return renderToString(
		<ScreenShareContext.Provider value={{ active }}>{children}</ScreenShareContext.Provider>,
	);
}

function attributes(html: string): string[] {
	return [...html.matchAll(/\s([a-z-]+)="([^"]*)"/g)].map((m) => `${m[1]}=${m[2]}`);
}

Deno.test("MoneyView masked — no figure in text, data-*, title or aria-*", () => {
	const html = shared(<MoneyView value={CONVERTED} displayCurrency="GBP" />, true);
	assertFalse(/\d/.test(html), html);
	assertFalse(html.includes("title="));
	assertFalse(html.includes("data-money-minor"));
	for (const attr of attributes(html)) assertFalse(/\d/.test(attr), attr);
	assert(html.includes("data-money-masked"));
	assert(html.includes(">£<"));
	assert(html.includes("••••••"));
	assert(html.includes("Amount hidden while screen sharing"));
	assert(html.includes("ui-obscure--mask"));
});

Deno.test("MoneyView masked — the sign and a trailing symbol stay, the run never varies", () => {
	const small = shared(<MoneyView minor={5} currency="GBP" sign="−" />, true);
	const large = shared(<MoneyView minor={987654321} currency="GBP" sign="−" />, true);
	assertEquals(small, large);
	assert(small.includes(`class="ui-money__sign">−<`));
	const suffixed = shared(<MoneyView minor={125050} currency="SEK" locale="sv-SE" />, true);
	assertFalse(/\d/.test(suffixed), suffixed);
	assert(suffixed.includes("kr"));
});

Deno.test("MoneyView masked — an exact figure drops its reference and carries no data-money", () => {
	const html = shared(
		<MoneyView
			value={{ minor: 9000, currency: "EUR", display: "€90.00", origin: null }}
			exact
			reference={{
				value: { minor: 7850, currency: "GBP", display: "£78.50", origin: null },
				rateLabel: "1 GBP = 1.15 EUR",
			}}
		/>,
		true,
	);
	assertFalse(/\d/.test(html), html);
	assertFalse(html.includes("data-money="));
	assertFalse(html.includes("Listed at"));
	assert(html.includes("data-money-masked"));
});

Deno.test("MoneyView masked — the ambient resolver masks where the context does not reach", () => {
	setAmbientScreenShareResolver(() => ({ active: true }));
	try {
		const html = renderToString(<MoneyView value={CONVERTED} displayCurrency="GBP" />);
		assertFalse(/\d/.test(html), html);
	} finally {
		setAmbientScreenShareResolver(null);
	}
});

Deno.test("MoneyView unmasked — unchanged: the figure, its origin and the bridge contract", () => {
	const html = shared(<MoneyView value={CONVERTED} displayCurrency="GBP" />, false);
	assert(html.includes(`data-money-minor="140078"`));
	assert(html.includes("1,234"));
	assert(html.includes("title="));
	assertFalse(html.includes("data-money-masked"));
	assertFalse(html.includes("ui-obscure"));
});

// #region Estimates (Decision #337, ruling M5 (f); FA C6, C13, D30)
const STALE_ORIGIN: MoneyValue = {
	minor: 7850,
	currency: "GBP",
	display: "£78.50",
	origin: {
		minor: 9000,
		currency: "EUR",
		display: "€90.00",
		fxRate: 0.872222,
		asOf: "2026-08-01T00:00:00Z",
		stale: true,
		provider: "seed",
	},
};

const AGGREGATE: MoneyValue = {
	minor: 123456,
	currency: "GBP",
	display: "£1,234.56",
	origin: null,
	estimated: true,
	asOf: "2026-12-10T09:00:00Z",
	stale: false,
	excluded: ["JPY", "KRW"],
};

/** The visible text, assistive-only spans removed and tags stripped. */
function visible(html: string): string {
	return html
		.replace(/<span class="ui-visually-hidden">[^<]*<\/span>/g, "")
		.replace(/<[^>]+>/g, "")
		.replace(/&amp;/g, "&");
}

Deno.test("MoneyView estimate — a converted figure opens with ≈ and keeps its origin, no tilde", () => {
	const html = shared(<MoneyView value={STALE_ORIGIN} displayCurrency="GBP" />, false);
	assert(html.includes(`class="ui-money__approx">≈<`), html);
	assert(html.includes("(€90.00 EUR)"), html);
	assertFalse(html.includes("(~"), html);
	assert(html.includes("ui-money--estimate"));
});

Deno.test("MoneyView estimate — inline, a stale rate earns visible words; the date stays in the label", () => {
	const html = shared(<MoneyView value={STALE_ORIGIN} displayCurrency="GBP" />, false);
	const text = visible(html);
	assert(text.includes("stale rate"), text);
	assertFalse(text.includes("Aug"), text);
	assert(html.includes("from 1 Aug 2026, now stale"), html);
});

Deno.test("MoneyView estimate — standalone, the note states the rate date on its own line", () => {
	const html = shared(<MoneyView value={STALE_ORIGIN} displayCurrency="GBP" size="hero" />, false);
	const text = visible(html);
	assert(text.includes("At stale rates from 1 Aug 2026"), text);
	assert(html.includes("ui-money__note"));
	assert(html.includes("ui-meta-line__item--tabular"));
});

Deno.test("MoneyView estimate — a total says ≈, its oldest rate's date and every currency it leaves out", () => {
	const html = shared(<MoneyView value={AGGREGATE} size="hero" />, false);
	const text = visible(html);
	assert(text.startsWith("≈£1,234"), text);
	assert(text.includes("At rates from 10 Dec 2026"), text);
	assert(text.includes("Excludes JPY · KRW"), text);
	assertFalse(text.includes("stale"), text);
	assert(html.includes(`data-money-estimated="1"`));
	assert(html.includes(`data-money-excluded="JPY KRW"`));
	assert(html.includes("excludes JPY and KRW"), html);
});

Deno.test("MoneyView estimate — inline, a total names what it leaves out but not its fresh date", () => {
	const text = visible(shared(<MoneyView value={AGGREGATE} />, false));
	assert(text.includes("excludes JPY · KRW"), text);
	assertFalse(text.includes("Dec"), text);
});

Deno.test("MoneyView estimate — hideNote drops the note and keeps the ≈", () => {
	const html = shared(<MoneyView value={STALE_ORIGIN} size="figure" hideNote hideOrigin />, false);
	const text = visible(html);
	assert(text.startsWith("≈£78"), text);
	assertFalse(text.includes("stale"), text);
	assert(html.includes(`data-money-hide-note="1"`));
});

Deno.test("MoneyView estimate — an exact figure and a same-currency figure carry no mark", () => {
	const exact = shared(<MoneyView value={STALE_ORIGIN} exact />, false);
	assertFalse(exact.includes("≈"), exact);
	const plain = shared(<MoneyView minor={1200} currency="GBP" displayCurrency="GBP" />, false);
	assertFalse(plain.includes("≈"), plain);
	assertFalse(plain.includes("ui-money__note"), plain);
	assertFalse(plain.includes("title="), plain);
});

Deno.test("MoneyView estimate — shown in its origin currency, a converted figure is exact again", () => {
	const html = shared(<MoneyView value={STALE_ORIGIN} displayCurrency="EUR" />, false);
	assertFalse(html.includes("≈"), html);
	assert(visible(html).startsWith("€90"), visible(html));
});

Deno.test("MoneyView estimate — the shorthand carries a total's marks onto its magnitude", () => {
	const html = shared(
		<MoneyView minor={500} currency="GBP" sign="−" marks={AGGREGATE} hideNote />,
		false,
	);
	assert(visible(html).startsWith("≈−£5.00"), visible(html));
});

Deno.test("MoneyView — the sign is spoken, so a negative figure is never heard as a positive one", () => {
	const plain = shared(
		<MoneyView minor={500} currency="GBP" displayCurrency="GBP" sign="−" />,
		false,
	);
	assert(plain.includes(`<span class="ui-visually-hidden">minus £5.00</span>`), plain);
	const marked = shared(
		<MoneyView minor={500} currency="GBP" sign="−" marks={AGGREGATE} hideNote />,
		false,
	);
	assert(/<span class="ui-visually-hidden">approximately minus £5\.00/.test(marked), marked);
	const exact = shared(<MoneyView minor={500} currency="GBP" sign="+" exact />, false);
	assert(exact.includes(`<span class="ui-visually-hidden">plus £5.00, exactly</span>`), exact);
});

Deno.test("MoneyView estimate — masked, no mark, note or date leaks a figure", () => {
	const html = shared(<MoneyView value={AGGREGATE} size="hero" />, true);
	assertFalse(/\d/.test(html), html);
	assertFalse(html.includes("ui-money__note"), html);
});
// #endregion
