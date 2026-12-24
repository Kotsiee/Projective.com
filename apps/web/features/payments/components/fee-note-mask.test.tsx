import { assert, assertFalse } from "@std/assert";
import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { renderToString } from "preact-render-to-string";
import { test } from "@projective/testing";
import type { FundingCharge, MoneyView, TicketFundingQuote } from "@projective/types/finance";
import { clientFeeRule } from "@projective/types/finance/fee-label";
import { SCREEN_SHARE_MASK, setScreenShareActive } from "@projective/ui/utils/screen-share";
import { OrderTotals, type OrderTotalsProps } from "@features/checkout/components/OrderTotals.tsx";
import { StagePicker } from "@features/checkout/components/StagePicker.tsx";
import { FundingConversion } from "./FundingConversion.tsx";
import { ServiceFeeLine } from "./ServiceFeeLine.tsx";

/**
 * The sentence that says how the service fee is worked out holds a formatted cap, so it is masked with
 * every other figure while screen sharing mode is on (DESIGN_SYSTEM.md §B.14 tier A). These hosts draw
 * it after the page has loaded, where the bridge's one text scrub no longer reaches.
 */

const usd = (minor: number): MoneyView => ({
	minor,
	currency: "USD",
	display: `$${(minor / 100).toFixed(2)}`,
	origin: null,
});
const RULE = clientFeeRule("USD");
const MASKED_RULE = RULE.replace(/\d+ a stage/, `${SCREEN_SHARE_MASK} a stage`);

function render(active: boolean, node: ComponentChildren): string {
	setScreenShareActive(active);
	try {
		return renderToString(<div>{node}</div>);
	} finally {
		setScreenShareActive(false);
	}
}

function checkMasked(node: () => ComponentChildren): void {
	assert(render(false, node()).includes(RULE), "the rule reads as written while the mode is off");
	const html = render(true, node());
	assert(html.includes(MASKED_RULE), "the rule keeps its words and loses its figure");
	assertFalse(/\$\d/.test(html), "no figure is left while the mode is on");
}

test("ServiceFeeLine: the fee and its rule are masked while sharing", () => {
	checkMasked(() => <ServiceFeeLine fee={usd(350)} note={RULE} />);
});

test("StagePicker: the fee rule and a too-low price's minimum are masked while sharing", () => {
	const stage = {
		stageId: "a",
		slug: "stg-a",
		name: "Design",
		order: 0,
		stageStatus: "open",
		phase: "now",
		amount: usd(10_350),
		clientFee: usd(350),
		fundable: true,
	};
	const quote = {
		projectId: "p",
		ticketId: "t",
		ticketSlug: "tkt-abc",
		ticketTitle: "Ticket",
		fundingStageId: "a",
		fundingStageName: null,
		amount: usd(10_350),
		clientFee: usd(350),
		blocked: null,
		stages: [
			stage,
			{ ...stage, stageId: "b", order: 1, amount: usd(621), clientFee: usd(21), fundable: false },
		],
		engagement: "project",
		escrowTtlHours: 168,
		prepaid: true,
		payer: { scope: "personal", id: "u" },
		walletBalance: usd(0),
	} as TicketFundingQuote;
	checkMasked(() => (
		<StagePicker
			quote={quote}
			selected={signal([])}
			onChange={() => {}}
			idPrefix="t"
			labelledBy="h"
		/>
	));
});

test("OrderTotals: the fee's rule is masked with the totals while sharing", () => {
	const zero = usd(0);
	const view = {
		totals: {
			subtotal: usd(10_350),
			creatorDiscounts: zero,
			promoDiscount: zero,
			taxes: zero,
			taxNote: null,
			processingContribution: zero,
			clientFee: usd(350),
			clientFeeNote: RULE,
			total: usd(10_350),
		},
		promo: null,
		buyerCharge: null,
		originTotals: [],
		currency: "USD",
		settlement: { currency: "USD", rates: [], fxAsOf: null, stale: false },
	} as unknown as OrderTotalsProps["view"];
	checkMasked(() => <OrderTotals view={view} />);
});

test("FundingConversion: the listed amount and the margin are masked while sharing", () => {
	const funding = {
		listed: { minor: 9_000, currency: "EUR", display: "€90.00", origin: null },
		charge: {
			quote: {
				rateLabel: "1 GBP = 1.17 EUR",
				marginBp: 250,
				marginLabel: "2.5% conversion fee",
				margin: { minor: 192, currency: "GBP", display: "£1.92", origin: null },
			},
		},
		payIn: { billing: "GBP", order: "EUR", selected: "GBP", conversion: null },
	} as unknown as FundingCharge;
	const lines = () => <FundingConversion funding={funding} onPayIn={() => {}} />;
	const shown = render(false, lines());
	assert(shown.includes("€90.00") && shown.includes("£1.92"), "real figures while it is off");
	const html = render(true, lines());
	assertFalse(/[€£]\d/.test(html), "no figure is left while it is on");
	assert(html.includes("2.5% conversion fee"), "a percentage is a rule, not an amount");
});
