/**
 * MoneyNote — a group of figures states its estimate once (Decision #337, ruling M5 (f)): the oldest
 * rate's date, whether any rate is stale, and every currency left out; rate statements only while not
 * screen sharing.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { renderToString } from "npm:preact-render-to-string@^6.7.0";
import type { ComponentChildren } from "preact";
import { MoneyNoteMarkup } from "./money-note.tsx";
import { ScreenShareContext } from "../../utils/core/screen-share.ts";
import type { MoneyValue } from "./currency-store.ts";
import { test } from "@projective/testing";

function render(children: ComponentChildren, active = false): string {
	return renderToString(
		<ScreenShareContext.Provider value={{ active }}>{children}</ScreenShareContext.Provider>,
	);
}

function text(html: string): string {
	return html.replace(/<[^>]+>/g, "");
}

const total = (over: Partial<MoneyValue>): MoneyValue => ({
	minor: 10_000,
	currency: "GBP",
	display: "£100.00",
	origin: null,
	estimated: true,
	asOf: "2026-12-10T09:00:00Z",
	stale: false,
	excluded: [],
	...over,
});

test("MoneyNote — the oldest date, stale if any is, every left-out currency, once", () => {
	const html = render(
		<MoneyNoteMarkup
			values={[
				total({}),
				total({ asOf: "2026-08-01T00:00:00Z", stale: true, excluded: ["KRW"] }),
				total({ excluded: ["JPY"] }),
			]}
		/>,
	);
	assertEquals(text(html), "At stale rates from 1 Aug 2026·Excludes JPY · KRW");
	assert(html.includes("ui-meta-line__item--tabular"));
});

test("MoneyNote — exact figures with nothing left out say nothing", () => {
	const html = render(
		<MoneyNoteMarkup values={[total({ estimated: false, asOf: null }), null, undefined]} />,
	);
	assertEquals(html, "");
});

test("MoneyNote — a held estimate and its rate statements, the rates dropped while sharing", () => {
	const estimate = { estimated: true, asOf: "2026-08-01T00:00:00Z", stale: true, excluded: [] };
	const shown = text(
		render(<MoneyNoteMarkup estimate={estimate} extra={["1 USD = 0.7874 GBP"]} />),
	);
	assertEquals(shown, "At stale rates from 1 Aug 2026·1 USD = 0.7874 GBP");
	const shared = text(
		render(<MoneyNoteMarkup estimate={estimate} extra={["1 USD = 0.7874 GBP"]} />, true),
	);
	assertFalse(shared.includes("USD"), shared);
	assert(shared.includes("1 Aug 2026"), shared);
});

test("MoneyNote — rate statements only beside an estimate: a figure read in its origin has none", () => {
	const inOrigin = render(
		<MoneyNoteMarkup
			values={[total({ estimated: false, asOf: null })]}
			extra={["1 USD = 0.7874 GBP"]}
		/>,
	);
	assertEquals(inOrigin, "");
	const leftOut = text(
		render(
			<MoneyNoteMarkup
				values={[total({ estimated: false, asOf: null, excluded: ["JPY"] })]}
				extra={["1 USD = 0.7874 GBP"]}
			/>,
		),
	);
	assertEquals(leftOut, "Excludes JPY");
});
