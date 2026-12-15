import { assert, assertEquals } from "@std/assert";
import { clientFeeFor, publishedFeeTerms, stageFeeFor } from "@projective/types/finance";
import { allProjects } from "./fixtures.ts";
import { findBoardPage } from "./board-fixtures.ts";
import { test } from "@projective/testing";

const TERMS = publishedFeeTerms("USD");

test("fixture release fees are the bracket commission, stage by stage, and nothing else comes off", () => {
	let checked = 0;
	for (const project of allProjects()) {
		const page = findBoardPage({ projectId: project.slug });
		if (!page) continue;
		for (const card of page.cards) {
			const fee = card.payments.find((p) => p.kind === "fee" && p.label.startsWith("Commission"));
			const release = card.payments.find((p) => p.kind === "release");
			if (!fee || !release) continue;
			let position = 0;
			let commission = 0;
			for (const stage of card.stages) {
				if (stage.costCents === null) continue;
				commission += stageFeeFor(stage.costCents, position, TERMS);
				position += stage.costCents;
			}
			assertEquals(-fee.amountCents, commission, card.id);
			assertEquals(release.amountCents, position - commission, card.id);
			checked++;
		}
	}
	assert(checked > 0, "no completed fixture ticket carries a commission row");
});

test("only the client's fixture trail holds the service fee, and the seller's never names it", () => {
	const seen = { client: 0, seller: 0 };
	for (const project of allProjects()) {
		const page = findBoardPage({ projectId: project.slug });
		if (!page) continue;
		for (const card of page.cards) {
			const held = card.payments.filter((p) => p.kind === "hold")
				.reduce((sum, p) => sum + p.amountCents, 0);
			if (held === 0) continue;
			const costs = card.stages.flatMap((s) => (s.costCents === null ? [] : [s.costCents]));
			const price = costs.reduce((a, b) => a + b, 0);
			const service = costs.reduce((sum, c) => sum + clientFeeFor(c, "USD"), 0);
			const named = card.payments.some((p) => p.label === "Service fee");
			if (page.viewerIsClient) {
				assertEquals(held, price + service, card.id);
				seen.client++;
			} else {
				assertEquals([held, named], [price, false], card.id);
				seen.seller++;
			}
		}
	}
	assert(seen.client > 0 && seen.seller > 0, "the corpus has no held ticket on one side");
});
