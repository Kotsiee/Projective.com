/**
 * pipeline-range.parity (readers) — every surface that quotes a Pipeline's per-ticket range reads
 * the ONE range, `pipelineRange` (`@projective/types/projects`, Decision #338 ruling P5 (e)), so none
 * quotes a figure the escrow will not hold: the explore card, the `/view` lane, and the workspace's
 * stage preview. Each end is the total a buyer pays, the service fee included (`buyerTotalFor`, Decision
 * #764). The helper itself is held to its fixture in `packages/types/projects/`.
 */
import { assertEquals } from "@std/assert";
import { pipelineRange } from "@projective/types/projects";
import type { ServiceItem } from "@projective/types/explore";
import { buyerTotalFor, toMajorUnits, toMinorUnits } from "@projective/types/finance";
import { composeViewPage } from "@server/services/explore/live-view.ts";
import { stagePreviewOf } from "@features/catalogue/core/stage-preview.ts";
import { newMilestone } from "@features/catalogue/core/offer-model.ts";
import { servicePriceParts } from "./pricing.ts";
import { test } from "@projective/testing";

// #region Fixture
/** Standard per-ticket prices in minor units: odd cents, a zero-exponent and a three-exponent code. */
const ROWS: readonly { currency: string; standard: number }[] = [
	{ currency: "USD", standard: 1 },
	{ currency: "USD", standard: 100 },
	{ currency: "USD", standard: 9_900 },
	{ currency: "USD", standard: 9_999 },
	{ currency: "GBP", standard: 40_000 },
	{ currency: "JPY", standard: 999 },
	{ currency: "KWD", standard: 12_345 },
];

/** A tiered Pipeline service at `standard`. */
function pipelineItem(currency: string, standard: number): ServiceItem {
	return {
		type: "services",
		id: "svc-1",
		serviceType: "Pipeline",
		ticketPrice: toMajorUnits(standard, currency) ?? 0,
		tieredIntensity: true,
		currency,
		price: "",
		owner: { handle: "seller", name: "Seller" },
		skills: [],
		tags: [],
	} as unknown as ServiceItem;
}

/** A catalogue that answers every lookup empty, so only the item's own price block is composed. */
const EMPTY_CATALOG = new Proxy({}, {
	get: (_target, key) => key === "items" ? [] : new Map(),
}) as never;

/** A major-unit span read back into minor units. */
function minorSpan(currency: string, low: number | undefined, high: number | undefined) {
	return { low: toMinorUnits(low ?? null, currency), high: toMinorUnits(high ?? null, currency) };
}
// #endregion

// #region The readers
for (const { currency, standard } of ROWS) {
	const priced = pipelineRange(standard, true);
	const range = {
		low: buyerTotalFor(priced.low, currency),
		high: buyerTotalFor(priced.high, currency),
	};

	test(`${currency} ${standard}: the explore card quotes the range`, () => {
		const parts = servicePriceParts(pipelineItem(currency, standard));
		assertEquals({ low: parts?.from.minor, high: parts?.to?.minor }, range);
	});

	test(`${currency} ${standard}: the /view lane quotes the range`, () => {
		const page = composeViewPage(EMPTY_CATALOG, pipelineItem(currency, standard) as never);
		assertEquals(minorSpan(currency, page.pricing.min, page.pricing.max), range);
	});

	test(`${currency} ${standard}: the stage preview quotes the range`, () => {
		const [stage] = stagePreviewOf([newMilestone(1, "Stage")], currency, standard, true);
		assertEquals(minorSpan(currency, stage.price.min, stage.price.max), range);
	});
}

test("the /view lane prints the charged figures, cents and all", () => {
	const page = composeViewPage(EMPTY_CATALOG, pipelineItem("USD", 9_900) as never);
	// $74.25 and its $2.59 fee; $148.50 and its $5.19.
	assertEquals(page.pricing.display, "$76.84 – $153.69");
});
// #endregion
