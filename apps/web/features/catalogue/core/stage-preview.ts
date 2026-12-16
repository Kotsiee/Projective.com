import { displayPrice, toMajorUnits } from "@projective/types/finance";
import { buyerPriceOf, type ProjectStage } from "@projective/types/explore";
import type { Milestone } from "@projective/types/catalogue";
import { cleanLines } from "./offer-model.ts";

/**
 * stage-preview — a Pipeline's stages as `/view`'s stage ledger reads them, so the workspace's
 * read-only preview renders through the buyer page's own component. A stage is quoted at its one ticket
 * price, else at the listing's baseline ticket. Figures are major units, never rounded: each is what a
 * buyer pays for a ticket, the service fee included, as the buyer page prints it.
 */

function slug(text: string): string {
	return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}

/** The pipeline's stages as the buyer page's ledger reads them. */
export function stagePreviewOf(
	stages: readonly Milestone[],
	currency: string,
	baselineMinor: number | null,
): ProjectStage[] {
	return stages.map((stage, i) => {
		const minor = stage.priceCents ?? baselineMinor;
		const price = minor === null ? null : buyerPriceOf(minor, currency);
		const total = toMajorUnits(price?.minor ?? 0, currency) ?? 0;
		const days = stage.turnaroundDays;
		return {
			id: `stage-${i + 1}-${slug(stage.name)}`,
			index: i + 1,
			name: stage.name.trim() || `Stage ${i + 1}`,
			description: stage.description,
			status: "upcoming",
			seatKind: "seats",
			openSeats: 0,
			seatsTotal: 0,
			seatsFilled: 0,
			roles: [],
			price: {
				min: total,
				max: total,
				label: price ? `${displayPrice(price.minor, currency)} / ticket` : "Priced on scope",
				serviceFee: price ? toMajorUnits(price.feeMinor, currency) ?? 0 : undefined,
			},
			skills: cleanLines(stage.skills).map((label) => ({ label, category: "technical" as const })),
			deliverables: cleanLines(stage.deliverables),
			turnaround: days ? `${days} ${days === 1 ? "day" : "days"}` : undefined,
			dependency: i > 0 ? `After ${stages[i - 1].name.trim() || `Stage ${i}`}` : undefined,
		};
	});
}
