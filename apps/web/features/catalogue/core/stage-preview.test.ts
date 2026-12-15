import { assertEquals } from "@std/assert";
import { ProjectStageSchema } from "@projective/types/explore";
import { newMilestone } from "./offer-model.ts";
import { stagePreviewOf } from "./stage-preview.ts";
import { test } from "@projective/testing";

test("stages map onto the buyer ledger's shape, priced as /view prices them", () => {
	const stages = [
		{
			...newMilestone(1, "Stage"),
			name: "Discovery",
			priceCents: 40_000,
			deliverables: ["Brief", " "],
		},
		{ ...newMilestone(2, "Stage"), name: "Build", skills: ["Figma"] },
	];
	const preview = stagePreviewOf(stages, "GBP", 30_000, true);
	for (const stage of preview) ProjectStageSchema.parse(stage);
	// £300 and £600 of work, each with its 3.5% service fee: what a buyer pays (Decision #764).
	assertEquals(preview[0].price, {
		min: 310.5,
		max: 621,
		label: "£310.50 – £621 / ticket",
		serviceFee: 10.5,
	});
	assertEquals(preview[1].price.min, 232.87, "an unpriced stage falls back to the baseline ticket");
	assertEquals(preview[0].deliverables, ["Brief"]);
	assertEquals(preview[1].dependency, "After Discovery");
	assertEquals(preview[1].skills, [{ label: "Figma", category: "technical" }]);
	assertEquals(stagePreviewOf(stages.slice(1), "GBP", null, true)[0].price.label, "Priced on scope");
});

test("a fixed-intensity stage is quoted at one price; a tiered one at the seller's own tier prices", () => {
	const stage = { ...newMilestone(1, "Stage"), name: "Build", priceCents: 40_000, highPriceCents: 70_000 };
	assertEquals(stagePreviewOf([stage], "GBP", null, false)[0].price, {
		min: 414,
		max: 414,
		label: "£414 / ticket",
		serviceFee: 14,
	});
	assertEquals(stagePreviewOf([stage], "GBP", null, true)[0].price, {
		min: 310.5,
		max: 724.5,
		label: "£310.50 – £724.50 / ticket",
		serviceFee: 10.5,
	});
});
