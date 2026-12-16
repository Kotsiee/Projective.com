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
			turnaroundDays: 3,
		},
		{ ...newMilestone(2, "Stage"), name: "Build", skills: ["Figma"] },
	];
	const preview = stagePreviewOf(stages, "GBP", 30_000);
	for (const stage of preview) ProjectStageSchema.parse(stage);
	// £400 of work and its 3.5% service fee: what a buyer pays (Decision #764).
	assertEquals(preview[0].price, { min: 414, max: 414, label: "£414 / ticket", serviceFee: 14 });
	assertEquals(preview[1].price.min, 310.5, "an unpriced stage falls back to the baseline ticket");
	assertEquals(preview[0].deliverables, ["Brief"]);
	assertEquals([preview[0].turnaround, preview[1].turnaround], ["3 days", undefined]);
	assertEquals(preview[1].dependency, "After Discovery");
	assertEquals(preview[1].skills, [{ label: "Figma", category: "technical" }]);
	assertEquals(stagePreviewOf(stages.slice(1), "GBP", null)[0].price.label, "Priced on scope");
});
